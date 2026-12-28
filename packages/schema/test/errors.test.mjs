import assert from 'node:assert/strict';
import test from 'node:test';
import {
  disposeQuietly,
  formatErrorMessage,
  ignoreExpectedError,
  isExpectedErrorCode,
} from '../src/errors.mjs';

function codedError(code, message = `err:${code}`) {
  const err = new Error(message);
  err.code = code;
  return err;
}

test('isExpectedErrorCode 正确匹配单码、数组、Set 与边界值', () => {
  assert.equal(isExpectedErrorCode(codedError('ENOENT'), 'ENOENT'), true);
  assert.equal(isExpectedErrorCode(codedError('ENOENT'), ['ENOTDIR', 'ENOENT']), true);
  assert.equal(isExpectedErrorCode(codedError('EACCES'), new Set(['ENOENT', 'EACCES'])), true);
  assert.equal(isExpectedErrorCode({ code: 'CUSTOM' }, ['CUSTOM']), true);

  assert.equal(isExpectedErrorCode(codedError('EIO'), ['ENOENT']), false);
  assert.equal(isExpectedErrorCode(new TypeError('boom'), ['ENOENT']), false);
  assert.equal(isExpectedErrorCode({ code: '' }, ['']), false);
  assert.equal(isExpectedErrorCode({ code: 404 }, ['404']), false);
  assert.equal(isExpectedErrorCode(null, ['ENOENT']), false);
  assert.equal(isExpectedErrorCode('ENOENT', ['ENOENT']), false);
});

test('ignoreExpectedError 同步场景仅忽略命中错误码并原样抛出非预期错误', () => {
  assert.equal(ignoreExpectedError(() => 42, ['ENOENT'], null), 42);
  assert.equal(
    ignoreExpectedError(() => { throw codedError('ENOENT'); }, ['ENOENT'], null),
    null,
  );
  assert.equal(
    ignoreExpectedError(() => { throw codedError('ENOENT'); }, 'ENOENT'),
    undefined,
  );

  const typeErr = new TypeError('bad type');
  assert.throws(
    () => ignoreExpectedError(() => { throw typeErr; }, ['ENOENT'], null),
    (err) => err === typeErr,
  );

  const corruptErr = codedError('SQLITE_CORRUPT', 'db corrupt');
  assert.throws(
    () => ignoreExpectedError(() => { throw corruptErr; }, ['ENOENT'], null),
    (err) => err === corruptErr,
  );

  assert.throws(
    () => ignoreExpectedError(/** @type {any} */ ('invalid'), ['ENOENT']),
    TypeError,
  );
});

test('ignoreExpectedError 异步函数与 Promise 场景仅忽略命中错误码', async () => {
  assert.equal(await ignoreExpectedError(Promise.resolve('ok'), ['ENOENT'], null), 'ok');
  assert.equal(
    await ignoreExpectedError(Promise.reject(codedError('ENOENT')), ['ENOENT'], 'missing'),
    'missing',
  );
  const missingList = await ignoreExpectedError(
    async () => { throw codedError('ENOTDIR'); },
    new Set(['ENOENT', 'ENOTDIR']),
    ['fallback'],
  );
  assert.deepEqual(missingList, ['fallback']);

  const syntaxErr = new SyntaxError('invalid json');
  await assert.rejects(
    () => ignoreExpectedError(async () => { throw syntaxErr; }, ['ENOENT'], null),
    (err) => err === syntaxErr,
  );

  const permErr = codedError('EPERM', 'denied');
  await assert.rejects(
    () => ignoreExpectedError(Promise.reject(permErr), ['ENOENT'], null),
    (err) => err === permErr,
  );
});

test('disposeQuietly 幂等吞掉清理异常并触发可选诊断回调', async () => {
  const seen = [];
  assert.equal(disposeQuietly(null, (e) => seen.push(e)), undefined);
  assert.equal(disposeQuietly(undefined, (e) => seen.push(e)), undefined);
  assert.equal(disposeQuietly(() => 'done', (e) => seen.push(e)), undefined);
  assert.equal(seen.length, 0);

  const syncErr = new Error('sync close boom');
  assert.equal(disposeQuietly(() => { throw syncErr; }, (e) => seen.push(e)), undefined);
  assert.deepEqual(seen, [syncErr]);

  const asyncErr = new Error('async rm boom');
  await disposeQuietly(async () => { throw asyncErr; }, (e) => seen.push(e));
  assert.deepEqual(seen, [syncErr, asyncErr]);

  const promiseErr = new Error('promise close boom');
  await disposeQuietly(Promise.reject(promiseErr), (e) => seen.push(e));
  assert.deepEqual(seen, [syncErr, asyncErr, promiseErr]);

  // 无回调时也不抛错
  assert.equal(disposeQuietly(() => { throw new Error('silent'); }), undefined);
  await disposeQuietly(Promise.reject(new Error('silent async')));
});

test('formatErrorMessage 安全格式化 unknown 异常', () => {
  assert.equal(formatErrorMessage(new Error('boom')), 'boom');
  assert.equal(formatErrorMessage(new TypeError('')), 'TypeError');
  assert.equal(formatErrorMessage('  text error  '), 'text error');
  assert.equal(formatErrorMessage('   ', 'fallback'), 'fallback');
  assert.equal(formatErrorMessage({ message: ' obj msg ' }), 'obj msg');
  assert.equal(formatErrorMessage({ code: 'ENOENT' }), 'ENOENT');
  assert.equal(formatErrorMessage(null, 'fallback'), 'fallback');
  assert.equal(formatErrorMessage(undefined, 'fallback'), 'fallback');
  assert.equal(formatErrorMessage({}, 'fallback'), 'fallback');
  assert.equal(formatErrorMessage(500), '500');
});
