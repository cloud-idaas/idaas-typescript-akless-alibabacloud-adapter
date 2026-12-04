# IDaaS Alibaba Cloud Credentials Adapter

[Simplified Chinese](README_zh.md) | English

Use IDaaS PAM temporary credentials with Alibaba Cloud OpenAPI, OSS, and SLS clients.

## Requirements and installation

Supports Node.js 20, 22, and 24, JavaScript CommonJS/ESM, and TypeScript 4.7 or later. This is a Node.js SDK, not a browser SDK. Check your registry for available beta versions; use a provided package archive when evaluating an unreleased version.

```sh
npm install @cloud-idaas/core-sdk@0.1.1-beta.0 @cloud-idaas/akless-alibabacloud-adapter@0.1.1-beta.0
```

## Usage

The Factory accepts an optional integer `durationSeconds` from 900 to 43200. Omit it to use the PAM default. The target role can impose a lower maximum. Alibaba Cloud enforces the RAM role’s `MaxSessionDuration`. For the default, call `createAlibabaCloudCredentialsProvider(roleId)`.

Configure Core using CLOUD_IDAAS_CONFIG_PATH or ~/.cloud_idaas/client-config.json. Provide developerApiEndpoint and an identity authorized for PAM access. Replace example identifiers with your settings. Save the following ESM example as `example.mjs` and run it with Node.js. CommonJS uses the same named exports through `require`; asynchronous calls belong inside an async function.

```javascript
import { IDaaSCredentialProviderFactory } from '@cloud-idaas/core-sdk';
import { createAlibabaCloudCredentialsProvider } from '@cloud-idaas/akless-alibabacloud-adapter';

await IDaaSCredentialProviderFactory.init();
try {
  const credentials = createAlibabaCloudCredentialsProvider('role-external-id', {
    durationSeconds: 1800,
  });
  try {
    const officialCredential = credentials.toAlibabaCloudCredential();
    await officialCredential.getCredential();
    // Pass officialCredential to the OpenAPI Config credential field.
    const ossOptions = await credentials.getOSSOptions();
    // Pass ossOptions to new OSS({ ...ossOptions, region: 'oss-cn-hangzhou', bucket: 'your-bucket', secure: true, authorizationV4: true }).
    // SLS uses new SLS({ credentialsProvider: credentials, region: 'cn-hangzhou', use_https: true }).
    // Await all service requests before closing the provider.
  } finally {
    credentials.close();
  }
} finally {
  await IDaaSCredentialProviderFactory.close();
}
```

## Integration notes

Use `toAlibabaCloudCredential()` for Alibaba Cloud OpenAPI clients, `getOSSOptions()` for OSS, or the provider's `getCredentials()` integration for SLS. Install the official service client needed by your application separately.

Use the refreshable OSS options for object requests. For V4 presigned URLs with ali-oss 6.23.0, create the signing client inside the callback so its key ID, secret and session token come from one STS snapshot.

```javascript
const url = await credentials.presignOSSUrl((options) =>
  new OSS({ ...options, region: 'oss-cn-hangzhou', bucket: 'your-bucket' }).signatureUrlV4(
    'GET',
    60,
    {},
    'your-object',
  ),
);
```

Applications that call `signatureUrlV4` directly on a long-lived ali-oss 6.23.0 client can apply the [6.23.0 compatibility patch](patches/ali-oss-6.23.0-v4.patch) to that dependency using their package manager. It reads the signing key ID after credential refresh. The callback example above works with the unmodified package.

The PAM endpoint must use HTTPS. If the role is omitted, the adapter reads `ALIBABA_CLOUD_ROLE_ARN`. When the adapter uses the default Core factory, its STS cache inherits the factory failure mode. Set `cache.failureMode` to override it.

The options object accepts `roleExternalId`, `developerApiEndpoint`, `idaasInstanceId`, and `credentialProvider`. `httpConfiguration.userAgent` customizes requests to IDaaS; cloud-service requests follow their official client's configuration.

## Examples and support

See [examples](examples) for CommonJS, ESM, and TypeScript samples. Report issues through [GitHub Issues](https://github.com/cloud-idaas/idaas-typescript-akless-alibabacloud-adapter/issues). Development instructions are in the repository's [contribution guide](https://github.com/cloud-idaas/idaas-typescript-akless-alibabacloud-adapter/blob/master/CONTRIBUTING.md).

## License

[Apache License 2.0](LICENSE).
