const assert = require('node:assert/strict');
const { IDaaSCredentialProviderFactory: Core } = require('@cloud-idaas/core-sdk');
const {
  createAlibabaCloudCredentialsProvider: create,
  IDaaSPamAlibabaCloudCredentialsProvider: Provider,
} = require('../src');

describe('Alibaba Cloud configuration', () => {
  it('resolves the environment role for the factory, constructor and builder, with explicit role precedence', async () => {
    const name = 'ALIBABA_CLOUD_ROLE_ARN';
    const previous = process.env[name];
    const roles = [];
    const pamClient = {
      async obtainAccessCredential(role) {
        roles.push(role);
        throw new Error('Test source unavailable');
      },
    };
    try {
      process.env[name] = 'env-role';
      for (const provider of [
        create({ pamClient }),
        new Provider({ pamClient }),
        Provider.builder().pamClient(pamClient).build(),
        create('explicit', { pamClient }),
        Provider.builder().roleExternalId('explicit').pamClient(pamClient).build(),
      ]) {
        try {
          await assert.rejects(provider.getCredentials());
        } finally {
          provider.close();
        }
      }
      assert.deepEqual(roles, ['env-role', 'env-role', 'env-role', 'explicit', 'explicit']);
      delete process.env[name];
      assert.throws(() => create({ pamClient }), /roleExternalId/);
    } finally {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    }
  });

  it('rejects plaintext explicit and factory endpoints before reading any bearer', () => {
    const original = Core.getConfig;
    let reads = 0;
    const credentialProvider = {
      async getAccessToken() {
        reads++;
        throw new Error('unexpected read');
      },
    };
    const options = { idaasInstanceId: 'fixture', credentialProvider };
    try {
      Core.getConfig = () => ({
        developerApiEndpoint: 'http://pam.invalid',
        idaasInstanceId: 'fixture',
      });
      for (const endpoint of [undefined, 'HTTP://pam.invalid']) {
        assert.throws(() => create('role', { ...options, developerApiEndpoint: endpoint }), {
          errorCode: 'InvalidEndpoint',
        });
      }
      for (const endpoint of ['pam.invalid', 'https://pam.invalid'])
        create('role', { ...options, developerApiEndpoint: endpoint }).close();
      assert.equal(reads, 0);
    } finally {
      Core.getConfig = original;
    }
  });

  it('inherits Core STRICT and honors an explicit LENIENT override up to hard expiry', async () => {
    const original = Core.getConfig;
    Core.getConfig = () => ({
      developerApiEndpoint: 'https://pam.invalid',
      idaasInstanceId: 'fixture',
      failureMode: 'STRICT',
    });
    try {
      for (const failureMode of [undefined, 'LENIENT']) {
        let now = Date.now();
        let unavailable = false;
        const provider = create('role', {
          credentialProvider: {
            async getAccessToken() {
              return 'fixture';
            },
          },
          httpClient: {
            async send() {
              if (unavailable) throw new Error('Test source unavailable');
              return {
                statusCode: 200,
                headers: {},
                body: JSON.stringify({
                  cloudAccountRoleAccessCredential: {
                    alibabaCloudStsToken: {
                      accessKeyId: 'id',
                      accessKeySecret: 'key',
                      securityToken: 'session',
                      expiration: new Date(now + 100_000).toISOString(),
                    },
                  },
                }),
              };
            },
          },
          cache: {
            failureMode,
            clock: () => now,
            random: () => 0,
            logger: { info() {}, warn() {}, error() {} },
          },
        });
        try {
          await provider.getCredentials();
          now += 90_000;
          unavailable = true;
          if (failureMode === 'LENIENT')
            assert.equal((await provider.getCredentials()).securityToken, 'session');
          else await assert.rejects(provider.getCredentials());
          now += 10_000;
          await assert.rejects(provider.getCredentials());
        } finally {
          provider.close();
        }
      }
    } finally {
      Core.getConfig = original;
    }
  });
});
