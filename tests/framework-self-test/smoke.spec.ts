import { once } from 'node:events';
import { createServer } from 'node:http';
import { test, expect } from '../Framework.Bootstrap';
import { logger } from '../../Framework.Initialise';
import { decrypt, encrypt } from '../../src/core/helpers/crypter';

test('@SMOKE @JOMANS That base framework features work as expected ', async ({
  testDataPublisher: _publisher,
  samplePageObject,
  apiMux,
}) => {
  logger.info('Env variable at test file is: ' + process.env.ENV);
  const loadedTestData = samplePageObject.showCurrentTestDataObject();

  // Check that an object is returned for test data
  await expect(typeof loadedTestData).toBe('object');

  // check that keys targetUrl key is present
  await expect(Object.keys(loadedTestData)).toContain('targetUrl');

  // check that globalTestUser key is present
  await expect(Object.keys(loadedTestData)).toContain('globalTestUser');

  // check that value of globalTestUser is not null
  await expect(loadedTestData['globalTestUser']).not.toBeNull();

  // check that api calls can be made using the apiMux object
  const response = await apiMux.sendRequest('GET', 'https://jsonplaceholder.typicode.com/todos/1');
  await expect(response.status()).toBe(200);
  const todo = await response.json();

  // assert object key value
  await expect(todo.userId).toBe(1);

  // assert that response object have 4 keys
  await expect(Object.keys(todo)).toHaveLength(4);

  // check that strings can be encrypted and decrypted
  const encrypted = encrypt('Hello World', 'changeMe');
  const decrypted = decrypt(encrypted, 'changeMe');
  await expect(decrypted).toBe('Hello World');
});

test('@SMOKE apiMux sends the JSON request body', async ({ apiMux }) => {
  const server = createServer((request, response) => request.pipe(response));
  server.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected a TCP address');

    const body = { message: 'Hello World' };
    const response = await apiMux.sendRequest(
      'POST',
      `http://127.0.0.1:${address.port}`,
      undefined,
      body,
    );
    expect(await response.json()).toEqual(body);
  } finally {
    server.close();
  }
});
