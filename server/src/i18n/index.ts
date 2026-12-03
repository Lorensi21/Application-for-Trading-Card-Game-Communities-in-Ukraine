import type { Request } from 'express';
import type { ZodIssue } from 'zod';

/**
 * Response-message localisation. Services keep throwing plain English AppErrors (the source of truth, also used in logs);
 * the error handler, sendOk and the rate limiter translate the outgoing `message` for clients that ask for Ukrainian
 * with `Accept-Language: uk`. An English message with no translation is sent as is, so nothing can break.
 */
export type Lang = 'en' | 'uk';

export function requestLang(req: Request | undefined): Lang {
  const header = req?.get('accept-language') ?? '';
  return /^\s*uk\b/i.test(header) ? 'uk' : 'en';
}

const UK: Record<string, string> = {
  // auth & access
  'Sign in required': 'Потрібно увійти',
  'This account is banned': 'Цей акаунт заблоковано',
  'A collector account is required': 'Потрібен акаунт колекціонера',
  'An administrator account is required': 'Потрібен акаунт адміністратора',
  'Your admin level cannot perform this action': 'Ваш рівень доступу не дозволяє цю дію',
  'Email or password is incorrect': 'Неправильна пошта або пароль',
  'An account with that email already exists': 'Акаунт із цією поштою вже існує',
  'That username is already taken': 'Це ім’я користувача вже зайняте',
  'That email or username is already registered': 'Ця пошта або ім’я користувача вже зареєстровані',
  'Enter a valid email address': 'Вкажіть коректну адресу пошти',
  'Account not found': 'Акаунт не знайдено',
  'User not found': 'Користувача не знайдено',
  'This reset link is invalid or has expired. Ask for a new one.': 'Посилання для скидання пароля недійсне або застаріло. Запросіть нове.',
  'This reset link is not valid': 'Посилання для скидання пароля недійсне',
  'Use letters, numbers, and underscores': 'Лише латинські літери, цифри та підкреслення',
  'You cannot ban your own account': 'Не можна заблокувати власний акаунт',
  'A super admin account cannot be banned here': 'Акаунт суперадміністратора не можна заблокувати',
  'A webhook secret or a signed-in buyer, seller, or admin is required':
    'Потрібен секрет вебхука або вхід як покупець, продавець чи адміністратор',
  // catalog
  'Card not found': 'Картку не знайдено',
  'Card not found in the catalog': 'Картки немає в каталозі',
  'Set not found': 'Сет не знайдено',
  'Card name is required': 'Вкажіть назву картки',
  'The card does not belong to this set': 'Картка не належить до цього сету',
  'Provide a set name when the set is not in the catalog yet': 'Вкажіть назву сету, якого ще немає в каталозі',
  // portfolio
  'Portfolio not found': 'Портфоліо не знайдено',
  'Portfolio item not found': 'Картку в портфоліо не знайдено',
  'You do not own this portfolio item': 'Ця картка не з вашого портфоліо',
  'That item is already in the portfolio': 'Ця картка вже є в портфоліо',
  'A portfolio item can hold at most 5 photos': 'До картки можна додати щонайбільше 5 фото',
  'Cancel the active listing before changing condition': 'Спершу скасуйте активне оголошення, а потім змінюйте стан',
  'A sold copy keeps the condition it was sold in': 'Продана картка зберігає стан, у якому її продали',
  'A sold copy cannot be listed again from this row': 'Продану картку не можна виставити повторно',
  'Cancel an active listing before removing the card. Sold copies stay in the portfolio.':
    'Спершу скасуйте активне оголошення, а потім видаляйте картку. Продані картки залишаються в портфоліо.',
  'This copy has escrow history and stays in the portfolio': 'Ця картка має історію ескроу й залишається в портфоліо',
  'This copy was listed and reported, so it stays in the portfolio as moderation history':
    'На оголошення цієї картки скаржилися, тож вона залишається в портфоліо як історія модерації',
  // listings & photos
  'Listing not found': 'Оголошення не знайдено',
  'This item already has an active listing': 'Ця картка вже має активне оголошення',
  'You can only list cards from your own portfolio': 'Виставляти можна лише картки з власного портфоліо',
  'You can only cancel your own listing': 'Скасувати можна лише власне оголошення',
  'Only an active listing can be cancelled': 'Скасувати можна лише активне оголошення',
  'Only a new or cancelled listing can be published': 'Опублікувати можна лише нове або скасоване оголошення',
  'Only a sold listing can be released after a return': 'Після повернення можна відновити лише продане оголошення',
  'Asking price must be greater than zero': 'Ціна має бути більшою за нуль',
  'Photos must be images you uploaded or official catalog art': 'Фото мають бути вашими завантаженнями або офіційними зображеннями каталогу',
  'One of the uploaded photos could not be found': 'Одне із завантажених фото не знайдено',
  'One of the uploaded photos could not be found. Upload it again.': 'Одне із завантажених фото не знайдено. Завантажте його ще раз.',
  'You can only use photos you uploaded yourself': 'Можна використовувати лише фото, які ви завантажили самі',
  'Add at least one photo of your own copy. The catalog image shows a perfect card, so buyers need to see yours.':
    'Додайте хоча б одне фото саме вашої картки. На зображенні з каталогу ідеальна картка, а покупцям треба бачити вашу.',
  'The seller has not dispatched this parcel yet, so it cannot be confirmed as delivered':
    'Продавець ще не відправив посилку, тож її не можна підтвердити як отриману',
  'This listing is already sold and its order is in escrow, so it cannot be taken down':
    'Це оголошення вже продано, кошти замовлення в ескроу, тож зняти його не можна',
  'This listing is already sold and its order is in escrow, so it cannot be taken down. Reply to the reporter and dismiss the report instead.':
    'Це оголошення вже продано, кошти замовлення в ескроу, тож зняти його не можна. Відповідайте автору скарги й відхиліть скаргу.',
  'The card scanner is not set up on this server yet (no Gemini API key). Search the catalog by card name instead.':
    'Сканер карток ще не налаштовано на сервері (немає ключа Gemini API). Знайдіть картку в каталозі за назвою.',
  "The card scanner is unavailable because Google rejected the server's Gemini API key. Search the catalog by card name instead.":
    'Сканер карток недоступний: Google відхилив ключ Gemini API сервера. Знайдіть картку в каталозі за назвою.',
  'The card scanner has used up its free Gemini allowance for now. Try again in a few minutes, or search the catalog by card name.':
    'Сканер карток вичерпав безкоштовний ліміт Gemini. Спробуйте за кілька хвилин або знайдіть картку в каталозі за назвою.',
  'The scanner could not read that answer. Try again in a few seconds.': 'Сканер не зміг розібрати відповідь. Спробуйте ще раз за кілька секунд.',
  'Too many password reset requests. Try again in 15 minutes.': 'Забагато запитів на скидання пароля. Спробуйте через 15 хвилин.',
  'Your current password is incorrect, so the email was not changed': 'Поточний пароль неправильний, тому пошту не змінено',
  'Your session has ended. Sign in again.': 'Ваш сеанс завершено. Увійдіть знову.',
  'Use at most 2 decimal places (whole kopiykas)': 'Не більше 2 знаків після коми (цілі копійки)',
  'Password is too long: use at most 72 bytes (about 36 Cyrillic letters)': 'Пароль задовгий: щонайбільше 72 байти (приблизно 36 кириличних літер)',
  'The minimum price is above the maximum price': 'Мінімальна ціна більша за максимальну',
  'Password reset emails are not set up on this server yet. Contact the site administrator.':
    'Листи для скидання пароля ще не налаштовано на сервері. Зверніться до адміністратора сайту.',
  'A card with this id is already in the catalog. Pick another id, or override its price instead.':
    'Картка з таким id вже є в каталозі. Виберіть інший id або змініть її ціну.',
  'Only JPEG, PNG, and WebP images are allowed': 'Дозволено лише зображення JPEG, PNG і WebP',
  'The file is not a readable image': 'Файл не є зображенням, яке можна прочитати',
  'Image is too small': 'Зображення замале',
  'The image is too small to read': 'Зображення замале для розпізнавання',
  'Images must be 5 MB or smaller': 'Зображення має бути не більше 5 МБ',
  'The upload was rejected': 'Завантаження відхилено',
  'Attach a card image': 'Додайте зображення картки',
  'Attach a photo': 'Додайте фото',
  'Attach an image': 'Додайте зображення',
  'That file does not exist. It may have been removed.': 'Такого файлу немає. Можливо, його видалено.',
  // escrow & delivery
  'You cannot buy your own listing': 'Не можна купити власне оголошення',
  'This listing is no longer available': 'Це оголошення вже недоступне',
  'Escrow amount must be greater than zero': 'Сума ескроу має бути більшою за нуль',
  'Escrow not found': 'Ескроу не знайдено',
  'Escrow was not created': 'Ескроу не створено',
  'Funds can only be locked from a pre-authorized hold': 'Заблокувати можна лише попередньо авторизовані кошти',
  'Only locked funds can be settled': 'Розрахуватися можна лише заблокованими коштами',
  'Only locked funds can be refunded': 'Повернути можна лише заблоковані кошти',
  'Only a refunded escrow can be opened again': 'Повторно відкрити можна лише ескроу з поверненими коштами',
  'Shipment not found': 'Відправлення не знайдено',
  'This parcel can no longer be marked delivered': 'Цю посилку вже не можна позначити доставленою',
  'Only the buyer, seller, or an admin can update this parcel': 'Оновлювати посилку може лише покупець, продавець або адміністратор',
  'Only the buyer can confirm delivery': 'Підтвердити отримання може лише покупець',
  'Only the seller can dispatch or return this parcel': 'Відправити чи повернути посилку може лише продавець',
  'Choose a Nova Poshta branch from the list for that city': 'Оберіть відділення Нової Пошти зі списку для цього міста',
  'Nova Poshta is not reachable right now. Try again in a moment': 'Нова Пошта зараз недоступна. Спробуйте трохи згодом',
  'Nova Poshta could not complete that lookup. Please try again': 'Нова Пошта не змогла виконати пошук. Спробуйте ще раз',
  'Delivery lookup is not configured: set NOVA_POSHTA_API_KEY on the server':
    'Пошук доставки не налаштовано: задайте NOVA_POSHTA_API_KEY на сервері',
  'Delivery lookup is misconfigured: the server Nova Poshta API key was rejected':
    'Пошук доставки налаштовано неправильно: Нова Пошта відхилила ключ API сервера',
  'Phone must look like +380501234567 (+380 and 9 digits)': 'Телефон має бути у форматі +380501234567 (+380 і 9 цифр)',
  'Type the city name in Ukrainian letters, for example Львів': 'Введіть назву міста українськими літерами, наприклад Львів',
  // reports
  'Report not found': 'Скаргу не знайдено',
  'You cannot report your own listing': 'Не можна скаржитися на власне оголошення',
  'You already have an open report on this listing': 'У вас уже є відкрита скарга на це оголошення',
  'This report is already resolved': 'Цю скаргу вже розглянуто',
  'Assign an admin before resolving': 'Спершу призначте адміністратора',
  // scanner
  'The scanner is busy right now. Try again in a few seconds.': 'Сканер зараз зайнятий. Спробуйте за кілька секунд.',
  // idempotency
  'A request with this Idempotency-Key is already running': 'Запит із цим Idempotency-Key уже виконується',
  'This Idempotency-Key was already used with a different request': 'Цей Idempotency-Key уже використано для іншого запиту',
  'Could not store the idempotency key': 'Не вдалося зберегти ключ ідемпотентності',
  'Send an Idempotency-Key header of 8–128 letters, numbers, underscores, or hyphens':
    'Надішліть заголовок Idempotency-Key з 8–128 літер, цифр, підкреслень або дефісів',
  // generic errors
  'Check the highlighted fields and try again': 'Перевірте позначені поля й спробуйте ще раз',
  'The request body is not valid JSON': 'Тіло запиту не є коректним JSON',
  'The request body is too large': 'Тіло запиту завелике',
  'The request was rejected': 'Запит відхилено',
  'That record already exists': 'Такий запис уже існує',
  'That record is still referenced elsewhere or points to something missing': 'Запис досі використовується деінде або посилається на відсутні дані',
  'A value is outside the allowed range': 'Значення поза допустимими межами',
  'A value has the wrong format': 'Значення має неправильний формат',
  'The record changed at the same time. Try again.': 'Запис змінився одночасно з вашим запитом. Спробуйте ще раз.',
  'Something went wrong on the server': 'На сервері сталася помилка',
  'Endpoint not found': 'Такого шляху API немає',
  'Must be a number': 'Має бути числом',
  // rate limits
  'Too many requests. Try again in a few minutes.': 'Забагато запитів. Спробуйте за кілька хвилин.',
  'Too many sign-in attempts. Try again in 15 minutes.': 'Забагато спроб входу. Спробуйте через 15 хвилин.',
  'Scanning too fast. Wait a minute and try again.': 'Забагато сканувань поспіль. Зачекайте хвилину й спробуйте ще раз.',
  'Too many order actions. Wait a few minutes and try again.': 'Забагато дій із замовленнями. Зачекайте кілька хвилин.',
  'Too many uploads. Wait a few minutes and try again.': 'Забагато завантажень. Зачекайте кілька хвилин.',
  'Too many lookups. Wait a few minutes and try again.': 'Забагато пошукових запитів. Зачекайте кілька хвилин.',
  // success notices
  'Account created': 'Акаунт створено',
  'Signed in': 'Вхід виконано',
  'Reset link sent. It works once and expires in 30 minutes.': 'Посилання надіслано. Воно спрацює один раз і діє 30 хвилин.',
  'No KOLODA account uses this email. Check the spelling or create an account.':
    'Немає акаунта KOLODA з цією поштою. Перевірте написання або створіть акаунт.',
  'We could not send the email right now. Try again in a few minutes.': 'Зараз не вдалося надіслати лист. Спробуйте ще раз за кілька хвилин.',
  'Password updated. You can sign in now': 'Пароль оновлено. Тепер можна увійти',
  'Email updated': 'Пошту оновлено',
  'Card added to your portfolio': 'Картку додано до портфоліо',
  'Condition updated': 'Стан оновлено',
  'Card removed from your portfolio': 'Картку видалено з портфоліо',
  'Photo added': 'Фото додано',
  'Listing published': 'Оголошення опубліковано',
  'Listing cancelled': 'Оголошення скасовано',
  'Escrow locked and Nova Poshta shipment created': 'Кошти заблоковано в ескроу, створено відправлення Новою Поштою',
  'Shipment updated': 'Відправлення оновлено',
  'Report filed': 'Скаргу надіслано',
  'Report resolved': 'Скаргу розглянуто',
  'User banned': 'Користувача заблоковано',
  'User unbanned': 'Користувача розблоковано',
  'Listing removed': 'Оголошення знято',
  'Price overridden': 'Ціну змінено вручну',
  'Card added to the catalog': 'Картку додано до каталогу',
  'Image stored': 'Зображення збережено',
  'Scan complete': 'Сканування завершено',
  'No catalog card matched this photo': 'Жодна картка з каталогу не збіглася з цим фото',
};

const ukShipping: Record<string, string> = {
  Pending: 'очікує відправлення',
  'On The Way': 'у дорозі',
  Delivered: 'доставлено',
  Returned: 'повернено',
};

const ukPlural = new Intl.PluralRules('uk-UA');
function scans(n: number): string {
  const form = ukPlural.select(n);
  return form === 'one' ? 'сканування' : form === 'few' ? 'сканування' : 'сканувань';
}
function seconds(n: number): string {
  const form = ukPlural.select(n);
  return form === 'one' ? 'секунду' : form === 'few' ? 'секунди' : 'секунд';
}

/** Messages built with values at runtime. */
const UK_PATTERNS: [RegExp, (...groups: string[]) => string][] = [
  // "Sets loaded", "Orders loaded", …: read-only notices the UI never shows, so one generic phrase is enough.
  [/^[\w ]+ loaded$/, () => 'Дані завантажено'],
  [/^Provide between (\d+) and (\d+) photos$/, (min, max) => `Додайте від ${min} до ${max} фото`],
  [/^Your admin level cannot (.+)$/, () => 'Ваш рівень доступу не дозволяє цю дію'],
  [
    /^This is a demo account: email to @(.+) is switched off, so no reset link was sent\.$/,
    (domain) => `Це демо-акаунт: листи на @${domain} вимкнено, тому посилання для скидання не надіслано.`,
  ],
  [
    /^Cannot move a (.+) parcel to (.+)$/,
    (from, to) => `Посилку зі статусом «${ukShipping[from] ?? from}» не можна перевести в «${ukShipping[to] ?? to}»`,
  ],
  [/^Wait (\d+) seconds before asking for another link\.$/, (n) => `Зачекайте ${n} ${seconds(Number(n))}, перш ніж просити нове посилання.`],
  [/^You used all (\d+) scans for today\. They reset at midnight UTC\.$/, (n) => `Ви використали всі ${n} ${scans(Number(n))} на сьогодні. Ліміт оновиться опівночі за UTC.`],
];

export function localize(message: string, lang: Lang): string {
  if (lang === 'en') return message;
  const exact = UK[message];
  if (exact) return exact;
  for (const [pattern, render] of UK_PATTERNS) {
    const match = message.match(pattern);
    if (match) return render(...match.slice(1));
  }
  return message;
}

const ukChars = (n: number) => {
  const form = ukPlural.select(n);
  return form === 'one' ? 'символ' : form === 'few' ? 'символи' : 'символів';
};

/** Field-level validation text. Custom schema messages go through the dictionary; Zod's built-in ones are rebuilt here. */
export function localizeIssue(issue: ZodIssue, lang: Lang): string {
  if (lang === 'en') return issue.message;
  if (UK[issue.message]) return UK[issue.message];
  switch (issue.code) {
    case 'invalid_type':
      return issue.received === 'undefined' ? 'Обов’язкове поле' : 'Неправильний тип значення';
    case 'too_small': {
      const min = Number(issue.minimum);
      if (issue.type === 'string') return min <= 1 ? 'Поле не може бути порожнім' : `Щонайменше ${min} ${ukChars(min)}`;
      if (issue.type === 'array') return `Щонайменше ${min} елемент(и)`;
      return issue.inclusive ? `Має бути не менше ${min}` : `Має бути більше ${min}`;
    }
    case 'too_big': {
      const max = Number(issue.maximum);
      if (issue.type === 'string') return `Щонайбільше ${max} ${ukChars(max)}`;
      if (issue.type === 'array') return `Щонайбільше ${max} елемент(и)`;
      return issue.inclusive ? `Має бути не більше ${max}` : `Має бути менше ${max}`;
    }
    case 'invalid_string':
      if (issue.validation === 'email') return 'Вкажіть коректну адресу пошти';
      if (issue.validation === 'uuid') return 'Неправильний ідентифікатор';
      if (issue.validation === 'url') return 'Неправильне посилання';
      return 'Неправильний формат';
    case 'invalid_enum_value':
      return `Оберіть одне зі значень: ${issue.options.join(', ')}`;
    case 'unrecognized_keys':
      return `Невідомі поля: ${issue.keys.join(', ')}`;
    default:
      return localize(issue.message, lang);
  }
}
