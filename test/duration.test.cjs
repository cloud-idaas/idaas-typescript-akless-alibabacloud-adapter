const assert = require('node:assert/strict');
const {
  IDaaSPamAklessCredentialFactory: Factory,
  IDaaSPamAlibabaCloudCredentialsProvider,
} = require('@cloud-idaas/akless-alibabacloud-adapter');

const adapterVersion = require('../package.json').version;

describe('Factory STS request contract', () => {
  it('validates Factory and Builder durations before resolving a PAM client', () => {
    for (const durationSeconds of [899, 43201, 900.5]) {
      assert.throws(
        () => Factory.createAlibabaCloudCredentialsProvider('role', { durationSeconds }),
        { errorCode: 'InvalidConfiguration' },
      );
      assert.throws(
        () =>
          IDaaSPamAlibabaCloudCredentialsProvider.builder()
            .roleExternalId('role')
            .durationSeconds(durationSeconds)
            .build(),
        { errorCode: 'InvalidConfiguration' },
      );
    }
  });
  it('forwards the Builder duration to an injected PAM client', async () => {
    const stop = new Error('test request');
    let args;
    const provider = IDaaSPamAlibabaCloudCredentialsProvider.builder()
      .roleExternalId('role')
      .durationSeconds(1800)
      .pamClient({
        async obtainAccessCredential(...received) {
          args = received;
          throw stop;
        },
      })
      .build();
    try {
      await assert.rejects(provider.getCredentials());
      assert.deepEqual(args, [
        'role',
        'idaas-typescript-akless-alibabacloud-adapter/' + require('../package.json').version,
        1800,
      ]);
    } finally {
      provider.close();
    }
  });
  for (const seconds of [undefined, 900, 1800, 43200]) {
    it(`sends the expected duration and adapter User-Agent for ${seconds ?? 'default'}`, async () => {
      const requests = [];
      const options = {
        ...(seconds === undefined ? {} : { durationSeconds: seconds }),
        developerApiEndpoint: 'https://pam.example',
        idaasInstanceId: 'instance',
        credentialProvider: {
          async getAccessToken() {
            return 'example';
          },
        },
        httpClient: {
          async send(request) {
            requests.push(request);
            return {
              statusCode: 200,
              headers: {},
              body: JSON.stringify({
                cloudAccountRoleAccessCredential: {
                  accessCredentialExpiresAt: Math.floor(Date.now() / 1000) + 900,
                  alibabaCloudStsToken: {
                    accessKeyId: 'id',
                    accessKeySecret: 'key',
                    securityToken: 'session',
                  },
                },
              }),
            };
          },
        },
      };
      const provider =
        seconds === 43200
          ? Factory.createAlibabaCloudCredentialsProvider({ roleExternalId: 'role', ...options })
          : Factory.createAlibabaCloudCredentialsProvider('role', options);
      try {
        await provider.getCredentials();
      } finally {
        provider.close();
      }
      const sls = Factory.createSLSCredentialsProvider({ roleExternalId: 'role', ...options });
      try {
        await sls.getCredentials();
      } finally {
        sls.close();
      }
      const oss = await Factory.createOSSCredentialOptions('role', options);
      oss.close();
      assert.equal(requests.length, 3);
      for (const request of requests) {
        const query = new URL(request.url).searchParams;
        assert.equal(query.get('cloudAccountRoleExternalId'), 'role');
        assert.equal(query.get('durationSeconds'), seconds?.toString() ?? null);
        const ua = request.headers['user-agent'];
        assert.ok(
          ua.startsWith(
            `idaas-typescript-akless-alibabacloud-adapter/${adapterVersion} idaas-typescript-core-sdk/`,
          ),
          ua,
        );
        assert.ok(
          ua.includes(` Node.js/${process.versions.node} OS(${process.platform}; ${process.arch})`),
          ua,
        );
        assert.ok(Buffer.byteLength(ua, 'utf8') <= 512, ua);
      }
    });
  }
});
