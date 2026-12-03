import path from 'path';
import nodemailer from 'nodemailer';
import { env } from '../config/env';

const LOGO_PATH = path.resolve(__dirname, '../../assets/email-logo.png');

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Sent from noreply@koloda.tech, which has no mailbox, so replies would be lost. */
const NO_REPLY = {
  en: 'This is an automatic message. Please do not reply to it.',
  uk: 'Це автоматичний лист. Будь ласка, не відповідайте на нього.',
};

/** One language's copy of an email. Every email carries English first and Ukrainian below it. */
type Section = { title: string; paragraphs: string[]; button?: { label: string; url: string }; footnote?: string };

function sectionHtml(section: Section, lang: 'en' | 'uk'): string {
  const body = section.paragraphs
    .map((text) => `<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#3a342d">${escapeHtml(text)}</p>`)
    .join('');
  const button = section.button
    ? `<p style="margin:24px 0"><a href="${escapeHtml(section.button.url)}" style="display:inline-block;background:#1c1915;color:#f6f1e8;text-decoration:none;padding:12px 26px;border-radius:999px;font-size:15px">${escapeHtml(section.button.label)}</a></p>`
    : '';
  const footnote = section.footnote
    ? `<p style="margin:0;font-size:13px;line-height:1.5;color:#6d645b">${escapeHtml(section.footnote)}</p>`
    : '';
  return `<div lang="${lang}"><h1 style="margin:0 0 16px;font-size:24px;color:#1c1915">${escapeHtml(section.title)}</h1>${body}${button}${footnote}</div>`;
}

/** Branded layout. The logo travels inside the email (cid attachment), so it shows without any public hosting. */
function layout(en: Section, uk: Section): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"></head><body style="margin:0;padding:24px;background:#f4efe6;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden">
<tr><td align="center" style="background:#111310;padding:24px"><img src="cid:koloda-logo" alt="KOLODA" width="180" style="display:block;border:0"></td></tr>
<tr><td style="padding:32px 32px 8px">${sectionHtml(en, 'en')}</td></tr>
<tr><td style="padding:0 32px"><div style="border-top:1px solid #e4dccf"></div></td></tr>
<tr><td style="padding:24px 32px">${sectionHtml(uk, 'uk')}</td></tr>
<tr><td style="padding:16px 32px;background:#f4efe6;font-size:12px;line-height:1.6;color:#6d645b">${escapeHtml(NO_REPLY.en)}<br>${escapeHtml(NO_REPLY.uk)}<br><span style="color:#9a8f82">KOLODA · UAH card desk · картки в гривнях</span></td></tr>
</table></body></html>`;
}

function sectionText(section: Section): string {
  return [
    section.title,
    '',
    ...section.paragraphs.flatMap((text) => [text, '']),
    ...(section.button ? [`${section.button.label}: ${section.button.url}`, ''] : []),
    ...(section.footnote ? [section.footnote] : []),
  ]
    .join('\n')
    .trim();
}

function plainText(en: Section, uk: Section): string {
  return `${sectionText(en)}\n\n— — —\n\n${sectionText(uk)}\n\n— — —\n${NO_REPLY.en}\n${NO_REPLY.uk}\n`;
}

let transport: ReturnType<typeof nodemailer.createTransport> | null = null;

/** Thrown when a hosted server has no SMTP configured, so callers can say so instead of pretending the email went out. */
export class MailNotConfiguredError extends Error {
  constructor() {
    super('SMTP_URL is not set');
    this.name = 'MailNotConfiguredError';
  }
}

/** Thrown for a recipient on MAIL_BLOCKED_DOMAINS, so a caller that must tell the user (password reset) can say why. */
export class MailSuppressedError extends Error {
  constructor(readonly domain: string) {
    super(`Email to ${domain} is switched off`);
    this.name = 'MailSuppressedError';
  }
}

const BLOCKED_DOMAINS = new Set(
  env.MAIL_BLOCKED_DOMAINS.split(',')
    .map((domain) => domain.trim().toLowerCase())
    .filter(Boolean),
);

/** Reserved test domains (RFC 2606 / 6761) can never receive mail; sending there only bounces. Always blocked. */
function isReservedDomain(domain: string): boolean {
  return /\.(test|example|invalid|localhost)$/.test(domain) || ['example.com', 'example.org', 'example.net'].includes(domain);
}

/** A local dev server (CLIENT_URL on localhost) may print emails, reset links included, to the console instead of sending them. */
function isLocalServer(): boolean {
  try {
    return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(env.CLIENT_URL).hostname);
  } catch {
    return false;
  }
}

async function deliver(to: string, subject: { en: string; uk: string }, en: Section, uk: Section): Promise<void> {
  const fullSubject = `${subject.en} · ${subject.uk}`;
  const text = plainText(en, uk);
  if (!env.SMTP_URL) {
    if (isLocalServer()) {
      console.log(`\n[mail disabled] "${fullSubject}" for ${to}:\n${text}\n`);
      return;
    }
    // On a hosted server the body never goes to the logs: it can hold a live password-reset link.
    console.warn(`[mail disabled] "${fullSubject}" for ${to} was not sent: SMTP_URL is not set`);
    throw new MailNotConfiguredError();
  }
  const domain = to.slice(to.lastIndexOf('@') + 1).toLowerCase();
  if (BLOCKED_DOMAINS.has(domain) || isReservedDomain(domain)) {
    console.log(`[mail suppressed] "${fullSubject}" for ${to}: ${domain} is on MAIL_BLOCKED_DOMAINS`);
    throw new MailSuppressedError(domain);
  }
  transport ??= nodemailer.createTransport(env.SMTP_URL);
  await transport.sendMail({
    from: env.MAIL_FROM,
    to,
    subject: fullSubject,
    text,
    html: layout(en, uk),
    attachments: [{ filename: 'koloda-logo.png', path: LOGO_PATH, cid: 'koloda-logo' }],
  });
}

export async function sendWelcome(to: string, userName: string): Promise<void> {
  await deliver(
    to,
    { en: 'Welcome to KOLODA, your account is ready', uk: 'Вітаємо в KOLODA, ваш акаунт готовий' },
    {
      title: `Congratulations, ${userName}!`,
      paragraphs: [
        'Your KOLODA collector account is ready.',
        'Scan cards with your camera, build a portfolio valued in UAH and trade with escrow protection.',
      ],
      button: { label: 'Open KOLODA', url: env.CLIENT_URL },
    },
    {
      title: `Вітаємо, ${userName}!`,
      paragraphs: [
        'Ваш акаунт колекціонера в KOLODA готовий.',
        'Скануйте картки камерою, збирайте портфоліо з оцінкою в гривнях і торгуйте під захистом ескроу.',
      ],
      button: { label: 'Відкрити KOLODA', url: env.CLIENT_URL },
    },
  );
}

export async function sendPasswordReset(to: string, link: string): Promise<void> {
  await deliver(
    to,
    { en: 'Reset your KOLODA password', uk: 'Скидання пароля KOLODA' },
    {
      title: 'Reset your password',
      paragraphs: ['Use the button below to choose a new password. The link works once and expires in 30 minutes.'],
      button: { label: 'Choose a new password', url: link },
      footnote: 'If you did not ask for this, you can ignore this email.',
    },
    {
      title: 'Скидання пароля',
      paragraphs: ['Натисніть кнопку нижче, щоб вибрати новий пароль. Посилання одноразове й діє 30 хвилин.'],
      button: { label: 'Вибрати новий пароль', url: link },
      footnote: 'Якщо ви не надсилали цей запит, просто проігноруйте лист.',
    },
  );
}

/** The moderator's reason is shown as written, in both sections. */
export async function sendListingRemoved(to: string, userName: string, cardName: string, reason: string): Promise<void> {
  await deliver(
    to,
    { en: `Your KOLODA listing "${cardName}" was removed`, uk: `Ваше оголошення «${cardName}» знято` },
    {
      title: 'Your listing was removed',
      paragraphs: [
        `Hi ${userName}, a KOLODA moderator removed your listing "${cardName}" from the marketplace.`,
        `Reason: ${reason}`,
        'The card is back in your portfolio and nothing was charged. If you think this was a mistake, fix what the moderator pointed out and list the card again from your portfolio.',
      ],
      button: { label: 'Open KOLODA', url: env.CLIENT_URL },
    },
    {
      title: 'Ваше оголошення знято',
      paragraphs: [
        `Вітаємо, ${userName}! Модератор KOLODA зняв ваше оголошення «${cardName}» з маркетплейсу.`,
        `Причина: ${reason}`,
        'Картка повернулася до вашого портфоліо, кошти не списано. Якщо вважаєте це помилкою, виправте те, на що вказав модератор, і виставте картку знову з портфоліо.',
      ],
      button: { label: 'Відкрити KOLODA', url: env.CLIENT_URL },
    },
  );
}

const uahEn = (amount: number) => `₴${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const uahUk = (amount: number) => `${amount.toLocaleString('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} грн`;
const kyivTime = (when: Date, locale: 'en-GB' | 'uk-UA') =>
  new Intl.DateTimeFormat(locale, {
    timeZone: 'Europe/Kyiv',
    weekday: 'short',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
  }).format(when);

/** Sent to the seller when a card sells: ship within the dispatch deadline, or the order is cancelled automatically. */
export async function sendDispatchDeadline(
  to: string,
  sale: { sellerName: string; buyerName: string; cardName: string; amountUAH: number; trackingNumber: string; deadline: Date; hours: number },
): Promise<void> {
  await deliver(
    to,
    { en: `You sold ${sale.cardName}: dispatch within ${sale.hours} hours`, uk: `Ви продали «${sale.cardName}»: відправте протягом ${sale.hours} годин` },
    {
      title: `You sold ${sale.cardName}`,
      paragraphs: [
        `Hi ${sale.sellerName}, @${sale.buyerName} bought your ${sale.cardName} for ${uahEn(sale.amountUAH)}. The money is held in escrow until the buyer confirms delivery.`,
        `Ship the card with Nova Poshta and mark the parcel "On the way" in your orders within ${sale.hours} hours, by ${kyivTime(sale.deadline, 'en-GB')} (Kyiv time).`,
        'If it is not dispatched by then, the order is cancelled automatically, the buyer gets the money back and the listing is taken off the market.',
      ],
      button: { label: 'Open your orders', url: `${env.CLIENT_URL}/orders` },
      footnote: `Order ${sale.trackingNumber}.`,
    },
    {
      title: `Ви продали «${sale.cardName}»`,
      paragraphs: [
        `Вітаємо, ${sale.sellerName}! Вашу картку «${sale.cardName}» куплено за ${uahUk(sale.amountUAH)} (покупець @${sale.buyerName}). Кошти зберігаються в ескроу, доки покупець не підтвердить отримання.`,
        `Відправте картку Новою поштою та позначте посилку «В дорозі» у своїх замовленнях протягом ${sale.hours} годин, до ${kyivTime(sale.deadline, 'uk-UA')} (за київським часом).`,
        'Якщо до цього часу посилку не відправлено, замовлення автоматично скасовується, покупцю повертаються кошти, а оголошення знімається з маркету.',
      ],
      button: { label: 'Відкрити замовлення', url: `${env.CLIENT_URL}/orders` },
      footnote: `Замовлення ${sale.trackingNumber}.`,
    },
  );
}

/** Sent when an order is cancelled because the parcel never left the seller: to the buyer, and to the seller if they missed the deadline. */
export async function sendOrderCancelled(
  to: string,
  order: { name: string; role: 'buyer' | 'seller'; cardName: string; amountUAH: number; trackingNumber: string; reason: 'dispatch_deadline' | 'seller_banned' },
): Promise<void> {
  const banned = order.reason === 'seller_banned';
  if (order.role === 'buyer') {
    await deliver(
      to,
      { en: `Order cancelled and refunded: ${order.cardName}`, uk: `Замовлення скасовано, кошти повернено: «${order.cardName}»` },
      {
        title: 'Your order was cancelled and refunded',
        paragraphs: [
          `Hi ${order.name}, your order ${order.trackingNumber} for ${order.cardName} was cancelled because ${banned ? "the seller's account was closed before the card was dispatched" : 'the seller did not dispatch it within 72 hours'}.`,
          `The full ${uahEn(order.amountUAH)} held in escrow has been returned to you.`,
        ],
        button: { label: 'Find another copy', url: `${env.CLIENT_URL}/market` },
      },
      {
        title: 'Замовлення скасовано, кошти повернено',
        paragraphs: [
          `Вітаємо, ${order.name}! Ваше замовлення ${order.trackingNumber} на «${order.cardName}» скасовано, бо ${banned ? 'акаунт продавця закрито до відправлення картки' : 'продавець не відправив посилку протягом 72 годин'}.`,
          `Усю суму ${uahUk(order.amountUAH)}, що зберігалася в ескроу, повернено вам.`,
        ],
        button: { label: 'Знайти інший примірник', url: `${env.CLIENT_URL}/market` },
      },
    );
    return;
  }
  await deliver(
    to,
    { en: `Order cancelled: ${order.cardName} was not dispatched in 72 hours`, uk: `Замовлення скасовано: «${order.cardName}» не відправлено за 72 години` },
    {
      title: 'An order was cancelled',
      paragraphs: [
        `Hi ${order.name}, the order ${order.trackingNumber} for ${order.cardName} (${uahEn(order.amountUAH)}) was cancelled because it was not dispatched within 72 hours. The buyer got the money back and the listing was taken off the market.`,
        'If you still want to sell the card, list it again from your portfolio when you can ship it within 72 hours of a sale.',
      ],
      button: { label: 'Open your portfolio', url: `${env.CLIENT_URL}/portfolio` },
    },
    {
      title: 'Замовлення скасовано',
      paragraphs: [
        `Вітаємо, ${order.name}! Замовлення ${order.trackingNumber} на «${order.cardName}» (${uahUk(order.amountUAH)}) скасовано, бо посилку не відправлено протягом 72 годин. Покупцю повернули кошти, а оголошення знято з маркету.`,
        'Якщо ви все ще хочете продати картку, виставте її знову з портфоліо, коли зможете відправити її протягом 72 годин після продажу.',
      ],
      button: { label: 'Відкрити портфоліо', url: `${env.CLIENT_URL}/portfolio` },
    },
  );
}
