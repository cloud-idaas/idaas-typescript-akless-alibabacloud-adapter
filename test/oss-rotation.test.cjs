const assert = require('node:assert/strict');
const OSS = require('ali-oss');
const { createAlibabaCloudCredentialsProvider } = require('../src');

function scenario() {
  let now = Date.now();
  let generation = 0;
  let unavailable = false;
  const lifetime = 900_000;
  const provider = createAlibabaCloudCredentialsProvider({
    roleExternalId: 'role',
    cache: { clock: () => now, random: () => 0, logger: { info() {}, warn() {}, error() {} } },
    pamClient: {
      async obtainAccessCredential() {
        if (unavailable) throw new Error('Test source unavailable');
        generation++;
        return {
          alibabaCloudStsToken: {
            accessKeyId: 'id' + generation,
            accessKeySecret: 'key' + generation,
            securityToken: 'session' + generation,
            expiration: new Date(now + lifetime).toISOString(),
          },
        };
      },
    },
  });
  return {
    provider,
    enterRefreshWindow() {
      now += lifetime * 0.9;
    },
    expire() {
      now += lifetime;
    },
    fail() {
      unavailable = true;
    },
    generations() {
      return generation;
    },
  };
}
function client(options) {
  return new OSS({ ...options, region: 'oss-cn-hangzhou', bucket: 'fixture-bucket' });
}

describe('OSS request signing during STS rotation', () => {
  for (const authorizationV4 of [false, true]) {
    it('refreshes before every retry with V4=' + authorizationV4, async () => {
      const state = scenario();
      try {
        const options = await state.provider.getOSSOptions();
        const oss = client({ ...options, authorizationV4 });
        assert.equal(oss.options.endpoint.protocol, 'https:');
        assert.equal(options.authorizationV4, true);
        const sessions = [];
        oss.urllib = {
          async request(_url, req) {
            const headers = Object.fromEntries(
              Object.entries(req.headers).map(([key, value]) => [key.toLowerCase(), value]),
            );
            sessions.push(headers['x-oss-security-token']);
            return {
              status: 200,
              headers: {},
              data: Buffer.from('ok'),
              res: { status: 200, headers: {} },
            };
          },
        };
        await oss.get('object');
        await oss.get('object');
        assert.equal(state.generations(), 1);
        state.expire();
        await oss.get('object');
        state.expire();
        state.fail();
        await assert.rejects(oss.get('object'));
        await Promise.all([assert.rejects(oss.get('object')), assert.rejects(oss.get('object'))]);
        assert.deepEqual(sessions, ['session1', 'session1', 'session2']);
      } finally {
        state.provider.close();
      }
    });
  }

  it('keeps each V4 URL on a single credential generation', async () => {
    const state = scenario();
    const presign = () =>
      state.provider.presignOSSUrl(async (options) => {
        const oss = client(options);
        const url = await oss.signatureUrlV4('GET', 60, {}, 'object');
        const query = new URL(url).searchParams;
        assert.equal(query.get('x-oss-credential').split('/')[0], options.accessKeyId);
        assert.equal(query.get('x-oss-security-token'), options.stsToken);
        return url;
      });
    try {
      await presign();
      state.expire();
      await Promise.all([presign(), presign()]);
      assert.equal(state.generations(), 2);
      await state.provider.presignOSSUrl(async (options) => {
        const signingClient = client(options);
        state.enterRefreshWindow();
        assert.equal((await state.provider.getCredentials()).accessKeyId, 'id3');
        const url = await signingClient.signatureUrlV4('GET', 60, {}, 'object');
        const query = new URL(url).searchParams;
        assert.equal(query.get('x-oss-credential').split('/')[0], 'id2');
        assert.equal(query.get('x-oss-security-token'), 'session2');
        return url;
      });
      await assert.rejects(
        state.provider.presignOSSUrl(async (options) => {
          const url = await client(options).signatureUrlV4('GET', 60, {}, 'object');
          state.expire();
          return url;
        }),
        { errorCode: 'InvalidExpiration' },
      );
    } finally {
      state.provider.close();
    }
  });
});
