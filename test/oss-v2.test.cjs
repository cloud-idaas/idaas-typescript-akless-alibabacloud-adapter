const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {
  IDaaSPamAlibabaCloudCredentialsProvider: Provider,
  IDaaSPamAklessCredentialFactory: Factory,
} = require('../src');
const quiet = { info() {}, warn() {}, error() {} };

function scenario(failureMode = 'LENIENT') {
  let now = Date.now();
  let calls = 0;
  let unavailable = false;
  let borrowedCloses = 0;
  const options = {
    roleExternalId: 'fixture-role',
    cache: { clock: () => now, random: () => 0, failureMode, logger: quiet },
    pamClient: {
      async obtainAccessCredential() {
        if (unavailable) throw new Error('Synthetic source unavailable');
        calls++;
        return {
          alibabaCloudStsToken: {
            accessKeyId: 'synthetic-id-' + calls,
            accessKeySecret: 'synthetic-key-' + calls,
            securityToken: 'synthetic-token-' + calls,
            expiration: new Date(now + 900000).toISOString(),
          },
        };
      },
      close() {
        borrowedCloses++;
      },
    },
  };
  return {
    options,
    calls: () => calls,
    borrowedCloses: () => borrowedCloses,
    advance: (ms) => (now += ms),
    fail: () => (unavailable = true),
  };
}

// Verify the official client's V4 signature independently, without its signer implementation.
function validSignature(request, expected) {
  const headers = request.headers.toNormalizedRecord();
  const match =
    /^OSS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/cn-hangzhou\/oss\/aliyun_v4_request,Signature=([a-f0-9]{64})$/.exec(
      headers.authorization || '',
    );
  if (
    !match ||
    match[1] !== expected.accessKeyId ||
    headers['x-oss-security-token'] !== expected.securityToken
  )
    return false;
  const canonicalHeaders = Object.keys(headers)
    .filter((name) => name.startsWith('x-oss-') || ['content-md5', 'content-type'].includes(name))
    .sort()
    .map((name) => name + ':' + headers[name].trim() + '\n')
    .join('');
  const canonical = [
    request.method,
    '/fixture-bucket/object',
    '',
    canonicalHeaders,
    '',
    'UNSIGNED-PAYLOAD',
  ].join('\n');
  const scope = match[2] + '/cn-hangzhou/oss/aliyun_v4_request';
  const toSign = [
    'OSS4-HMAC-SHA256',
    headers['x-oss-date'],
    scope,
    crypto.createHash('sha256').update(canonical).digest('hex'),
  ].join('\n');
  let key = 'aliyun_v4' + expected.accessKeySecret;
  for (const part of [match[2], 'cn-hangzhou', 'oss', 'aliyun_v4_request'])
    key = crypto.createHmac('sha256', key).update(part).digest();
  return crypto.createHmac('sha256', key).update(toSign).digest('hex') === match[3];
}

describe('OSS V2 credential view', () => {
  it('shares retrieval and returns independent Dates without changing generic snapshots', async () => {
    const state = scenario();
    const provider = new Provider(state.options);
    const view = provider.toOSSV2CredentialsProvider();
    try {
      assert.equal(state.calls(), 0);
      const values = await Promise.all(Array.from({ length: 12 }, () => view.getCredentials()));
      assert.equal(state.calls(), 1);
      assert(values.every((v) => v.expiration instanceof Date));
      assert.equal(values[0].securityToken, 'synthetic-token-1');
      const deadline = values[1].expiration.getTime();
      values[0].expiration.setTime(0);
      values[0].accessKeyId = 'mutated';
      assert.equal((await view.getCredentials()).expiration.getTime(), deadline);
      assert.equal(values[1].accessKeyId, 'synthetic-id-1');
      assert.equal(typeof (await provider.getCredentials()).expiration, 'string');
    } finally {
      view.close();
    }
    assert.equal(state.borrowedCloses(), 0);
    await assert.rejects(view.getCredentials(), { errorCode: 'Closed' });
    await assert.rejects(provider.getCredentials(), { errorCode: 'Closed' });
    view.close();
  });

  it('supports the existing role and options factory signatures without eager retrieval', async () => {
    const state = scenario();
    const first = Factory.createOSSV2CredentialsProvider(state.options);
    const second = Factory.createOSSV2CredentialsProvider('fixture-role', state.options);
    try {
      assert.equal(state.calls(), 0);
      assert.equal((await first.getCredentials()).accessKeyId, 'synthetic-id-1');
      assert.equal((await second.getCredentials()).accessKeyId, 'synthetic-id-2');
    } finally {
      first.close();
      second.close();
    }
    assert.equal(state.borrowedCloses(), 0);
  });

  for (const mode of ['LENIENT', 'STRICT']) {
    it('preserves ' + mode + ' refresh failures and rejects hard expiry', async () => {
      const state = scenario(mode);
      const view = Factory.createOSSV2CredentialsProvider(state.options);
      try {
        await view.getCredentials();
        state.advance(810000);
        state.fail();
        if (mode === 'LENIENT')
          assert.equal((await view.getCredentials()).accessKeyId, 'synthetic-id-1');
        else await assert.rejects(view.getCredentials());
        state.advance(100000);
        await assert.rejects(view.getCredentials());
        await assert.rejects(view.getCredentials());
      } finally {
        view.close();
      }
    });
  }

  it('rejects a closed view while its borrowed source is still resolving', async () => {
    const state = scenario();
    let release;
    const obtain = state.options.pamClient.obtainAccessCredential;
    state.options.pamClient.obtainAccessCredential = () =>
      new Promise((resolve) => {
        release = async () => resolve(await obtain());
      });
    const view = Factory.createOSSV2CredentialsProvider(state.options);
    const pending = assert.rejects(view.getCredentials(), { errorCode: 'Closed' });
    await Promise.resolve();
    view.close();
    await release();
    await pending;
    assert.equal(state.borrowedCloses(), 0);
  });
});

// The official OSS V2 package supports Node 22+, while the IDaaS adapter still supports Node 20.
(Number(process.versions.node.split('.')[0]) >= 22 ? describe : describe.skip)(
  'Official OSS V2 client',
  () => {
    it('uses one client across rotation and sends nothing on expired or closed credentials', async () => {
      const { Client, HeadObject } = require('@alicloud/oss-v2');
      const state = scenario();
      const view = Factory.createOSSV2CredentialsProvider(state.options);
      const generations = [];
      const client = new Client({
        region: 'cn-hangzhou',
        credentialsProvider: view,
        retryMaxAttempts: 1,
        transport: {
          async send(request) {
            const generation = state.calls();
            const expected = {
              accessKeyId: 'synthetic-id-' + generation,
              accessKeySecret: 'synthetic-key-' + generation,
              securityToken: 'synthetic-token-' + generation,
            };
            assert.equal(request.url, 'https://fixture-bucket.oss-cn-hangzhou.aliyuncs.com/object');
            assert.equal(request.method, 'HEAD');
            assert(validSignature(request, expected));
            assert(!validSignature(request, { ...expected, accessKeySecret: 'wrong-secret' }));
            assert(!validSignature(request, { ...expected, securityToken: 'tampered-token' }));
            generations.push(generation);
            return { status: 'OK', statusCode: 200, headers: { 'content-length': '0' } };
          },
        },
      });
      const send = () => client.send(new HeadObject({ bucket: 'fixture-bucket', key: 'object' }));
      try {
        await send();
        await send();
        state.advance(900001);
        await send();
        assert.deepEqual(generations, [1, 1, 2]);
        state.advance(900001);
        state.fail();
        await assert.rejects(send());
        await assert.rejects(send());
        view.close();
        await assert.rejects(send());
        assert.deepEqual(generations, [1, 1, 2]);
      } finally {
        view.close();
      }
    });
  },
);
