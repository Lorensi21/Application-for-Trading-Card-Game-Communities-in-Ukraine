/** API tests for accounts: sign-up, sign-in, sessions and password reset. */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { api, PASSWORD, printed, registerUser, useTestServer } from './helpers';

useTestServer();

describe('Accounts', () => {
  test('the API reports that it is up', async () => {
    const health = await api('GET', '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.body.success, true);
  });

  test('a new collector gets a token and an empty portfolio straight away', async () => {
    const result = await api('POST', '/api/auth/register', {
      body: { email: 'Olena@Example.test', password: PASSWORD, userName: 'olena' },
    });
    assert.equal(result.status, 201);
    assert.match(result.body.data.token, /^[\w-]+\.[\w-]+\.[\w-]+$/);
    assert.equal(result.body.data.user.email, 'olena@example.test');
    assert.equal(result.body.data.user.userName, 'olena');
    assert.equal(result.body.data.user.portfolio.itemCount, 0);
  });

  test('an email or username that is already used is refused', async () => {
    const email = await api('POST', '/api/auth/register', {
      body: { email: 'olena@example.test', password: PASSWORD, userName: 'olena2' },
    });
    assert.equal(email.status, 409);
    assert.equal(email.body.error.code, 'EMAIL_TAKEN');
    const name = await api('POST', '/api/auth/register', {
      body: { email: 'other@example.test', password: PASSWORD, userName: 'olena' },
    });
    assert.equal(name.status, 409);
    assert.equal(name.body.error.code, 'USERNAME_TAKEN');
  });

  test('invalid input is rejected and each wrong field is named', async () => {
    const result = await api('POST', '/api/auth/register', {
      body: { email: 'not-an-email', password: 'short', userName: 'a b' },
    });
    assert.equal(result.status, 422);
    assert.equal(result.body.error.code, 'VALIDATION_ERROR');
    const fields = result.body.error.details.map((issue: { path: string }) => issue.path).sort();
    assert.deepEqual(fields, ['email', 'password', 'userName']);
  });

  test('a visitor cannot sign up as an administrator', async () => {
    const result = await api('POST', '/api/auth/register', {
      body: { email: 'sneaky@example.test', password: PASSWORD, userName: 'sneaky', roleType: 'Admin' },
    });
    assert.equal(result.status, 422);
    assert.equal(result.body.error.code, 'VALIDATION_ERROR');
  });

  test('a wrong password and an unknown email get the same answer', async () => {
    const wrongPassword = await api('POST', '/api/auth/login', { body: { email: 'olena@example.test', password: 'wrong-password' } });
    const unknownEmail = await api('POST', '/api/auth/login', { body: { email: 'nobody@example.test', password: PASSWORD } });
    for (const result of [wrongPassword, unknownEmail]) {
      assert.equal(result.status, 401);
      assert.equal(result.body.error.code, 'INVALID_CREDENTIALS');
    }
    const ok = await api('POST', '/api/auth/login', { body: { email: 'olena@example.test', password: PASSWORD } });
    assert.equal(ok.status, 200);
  });

  test('the profile needs a valid token', async () => {
    assert.equal((await api('GET', '/api/auth/me')).status, 401);
    assert.equal((await api('GET', '/api/auth/me', { token: 'not-a-token' })).status, 401);
    const { token } = await registerUser('taras');
    const me = await api('GET', '/api/auth/me', { token });
    assert.equal(me.status, 200);
    assert.equal(me.body.data.userName, 'taras');
  });

  test('a password reset link works once and ends the old sessions', async () => {
    const user = await registerUser('marta');
    const requested = await api('POST', '/api/auth/forgot-password', { body: { email: user.email } });
    assert.equal(requested.status, 200);

    // SMTP is off in tests, so the email is printed to the console instead of being sent.
    const resetToken = printed.join('\n').match(/reset-password\?token=([a-f0-9]{64})/)?.[1];
    assert.ok(resetToken, 'the reset email with its link was written to the console');

    const newPassword = 'a-brand-new-password';
    const reset = await api('POST', '/api/auth/reset-password', { body: { token: resetToken, password: newPassword } });
    assert.equal(reset.status, 200);

    const oldSession = await api('GET', '/api/auth/me', { token: user.token });
    assert.equal(oldSession.status, 401);
    assert.equal(oldSession.body.error.code, 'SESSION_EXPIRED');

    const signIn = await api('POST', '/api/auth/login', { body: { email: user.email, password: newPassword } });
    assert.equal(signIn.status, 200);

    const reused = await api('POST', '/api/auth/reset-password', { body: { token: resetToken, password: 'yet-another-password' } });
    assert.equal(reused.status, 400);
    assert.equal(reused.body.error.code, 'INVALID_RESET_TOKEN');
  });

  test('a reset for an email without an account says so', async () => {
    const result = await api('POST', '/api/auth/forgot-password', { body: { email: 'ghost@example.test' } });
    assert.equal(result.status, 404);
    assert.equal(result.body.error.code, 'NO_ACCOUNT');
  });
});
