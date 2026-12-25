# IDaaS Alibaba Cloud Credentials Adapter

[Simplified Chinese](README_zh.md) | English

Use IDaaS PAM temporary credentials with Alibaba Cloud OpenAPI, OSS, and SLS clients.

## Requirements and installation

Supports Node.js 20, 22, and 24, JavaScript CommonJS/ESM, and TypeScript 4.7 or later. This is a Node.js SDK, not a browser SDK. Check your registry for available beta versions; use a provided package archive when evaluating an unreleased version.

The unreleased adapter candidate is `0.1.2-beta.0` and requires Core `0.1.2-beta.0`. Install Core from npm alongside the supplied archive:

```sh
npm install @cloud-idaas/core-sdk@0.1.2-beta.0 ./cloud-idaas-akless-alibabacloud-adapter-0.1.2-beta.0.tgz
```

## Usage

The Factory accepts an optional integer `durationSeconds` from 900 to 43200. Omit it to use the PAM default. The target role can impose a lower maximum. Alibaba Cloud enforces the RAM role’s `MaxSessionDuration`. For the default, call `createAlibabaCloudCredentialsProvider(roleId)`.

Configure Core using CLOUD_IDAAS_CONFIG_PATH or ~/.cloud_idaas/client-config.json; see the [Core configuration guide](https://github.com/cloud-idaas/idaas-typescript-core-sdk/blob/main/README.md#configuration). Provide developerApiEndpoint and an identity authorized for PAM access. Replace example identifiers with your settings. Save the following ESM example as `example.mjs` and run it with Node.js. CommonJS uses the same named exports through `require`; asynchronous calls belong inside an async function.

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

## OSS V2

Install `@alicloud/oss-v2@0.1.0` separately and use Node.js 22 or later for this integration. The official V2 client is in Preview. Its 0.1.0 declarations use TypeScript 5 syntax; the V2 TypeScript example is checked with TypeScript 5.9.3. Existing adapter interfaces retain Node.js 20 and TypeScript 4.7 support. OSS V2 is a separate client generation from `ali-oss`; V4 describes a signature algorithm, not that client generation.

Use `IDaaSPamAklessCredentialFactory.createOSSV2CredentialsProvider(roleOrOptions, options)` with the same role/configuration arguments as the generic factory. It returns a lazy provider; no STS request occurs during construction. See the complete [OSS V2 example](examples/oss-v2.ts).

To run the example from an application project with the Core and adapter packages installed, configure a Core identity authorized for the target PAM role. The role must allow [`oss:GetObject`](https://help.aliyun.com/en/oss/developer-reference/headobject) for an existing object. The example reads object metadata without downloading or modifying its content.

```sh
npm install @alicloud/oss-v2@0.1.0
npm install --save-dev typescript@5.9.3 @types/node@20.17.0
node -e "require('node:fs').copyFileSync('node_modules/@cloud-idaas/akless-alibabacloud-adapter/examples/oss-v2.ts', 'oss-v2-example.cts')"
```

Replace `role-external-id`, `your-bucket`, `your-object`, and the region in `oss-v2-example.cts` with your authorized settings, then compile and run:

```sh
npx tsc oss-v2-example.cts --outDir .oss-v2-example --target ES2020 --module Node16 --moduleResolution Node16 --strict --skipLibCheck false
node .oss-v2-example/oss-v2-example.cjs
```

Success exits with code 0 and no output; failure prints `OSS V2 example failed` and exits with code 1.

To share an existing generic provider, pass `credentials.toOSSV2CredentialsProvider()` to the V2 client's `credentialsProvider`. The view reuses that provider's cache and refresh policy, returns independent snapshots with `expiration: Date`, and rejects hard-expired or closed credentials. Do not pass the generic provider directly: its existing `expiration` remains an ISO string.

Call `close()` on the view after outstanding requests finish; it also closes the underlying IDaaS provider. Borrowed identity, HTTP and role-query resources remain caller-owned. Configure the OSS client's region, transport and proxy separately; the adapter does not create or close the OSS client.

## Integration notes

Use `toAlibabaCloudCredential()` for Alibaba Cloud OpenAPI clients, `getOSSOptions()` for OSS V1 (`ali-oss`), or the provider's `getCredentials()` integration for SLS. Install the official service client needed by your application separately.

Use the refreshable `ali-oss` options for object requests. For V4 presigned URLs with ali-oss 6.23.0, create the signing client inside the callback so its key ID, secret and session token come from one STS snapshot.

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

## Error handling in `0.1.2-beta.0`

Use `classifyError(err)` from `@cloud-idaas/core-sdk` to inspect SDK errors, including errors wrapped by a credential provider or cache. Use `statusCode` or the HTTP exception type for status checks (4xx `ClientException`, 5xx `ServerException`). The `errorCode` field now preserves valid service codes, including unfamiliar ones. `HTTP_<status>` is a fallback for missing or invalid codes. For troubleshooting, `requestId` can come from a response header such as `X-IDaaS-Request-Id` even when the body is empty or non-JSON.

A POP HTTP 200 response with `code: 401` and no expected payload raises `ClientException` with `statusCode: 401`.

HTTP 400 with `Throttling.User` qualifies for STS retries. The OpenAPI, OSS and SLS clients keep their own service request policies.

### STS refresh and fallback

Concurrent calls to the same provider share one STS refresh. The provider retries at most three times, only for throttling on first acquisition or after expiry. Each delay uses the longer of the local jittered wait (150–300, 300–600, then 550–1100 ms) and a valid `Retry-After`. The 2-second budget limits scheduled backoffs. A late wake-up counts against future waits. The scheduled retry still runs if the 3500 ms budget and caller deadline allow it. A separate 3500 ms soft budget starts at the first attempt and includes network time and actual waits. The provider skips the retry if the planned wait would exhaust the budget or if the budget is exhausted on waking. An in-flight request can succeed after 3500 ms.

Until a credential has been cached successfully, only a valid server delay can block a new attempt after failure. Ordinary renewal failures preserve usable credentials. Both modes can return them during background prefetch. Once a refresh must be awaited, the default `LENIENT` allows fallback on failure or during cooldown. Set `cache.failureMode` to `STRICT` to receive the error instead. Neither mode returns expired credentials.

After each failed renewal or post-expiry refresh, the local cooldown grows from 1 to 2, 4, 8 and finally 10 seconds, plus 0–20% jitter. A valid `Retry-After` on throttling or HTTP 503 can delay the next refresh for up to 60 seconds, even across expiry. Expiry clears the previous local cooldown once. During cooldown, calls use an allowed fallback or fail without sending another request. The first eligible call can refresh immediately. If it fails, cooldown starts at 1 second again. A successful cache update resets the delay.

Keep retries out of custom HTTP clients and injected role queries to avoid multiplying requests.

## Transport configuration and inheritance

Options and builders accept `clientContext`, `transportConfiguration`, and `httpConfiguration`. Capture an initialized Core factory's `getClientContext()` and pass it explicitly to retain that factory's endpoints, provider and effective proxy/TLS/timeouts. Fully specified standalone endpoint, instance and provider do not consult the global factory.

Explicit transport snapshots and raw HTTP configuration are mutually exclusive. Explicit configuration overrides inherited transport. An inherited external HTTP client cannot reveal its route: provide `httpClient` or independent HTTP configuration, otherwise construction fails with `PamTransportConfigurationRequired`. Overriding the context's instance also requires an explicit provider. All proxy/default rules are resolved by Core. STS caches inherit the selected context's failure mode unless `cache.failureMode` explicitly overrides it. Errors preserve their source category, code and safe context/cause; PAM uses fixed messages instead of server-provided descriptions. Close releases owned requests and resources while leaving injected sources open.

## Dependency and migration notes

The adapter uses Core directly for HTTP, effective configuration, and cache mechanics. PAM Client is optional and is not required to install, run, or type-check the adapter. Service SDKs remain separate dependencies.

Existing constructors, factories, builders, and `pamClient` injection remain available. `RoleCredentialSource` is the structural query interface; an existing PAM Client can be passed without transferring ownership. An injected query source controls its own authentication and transport. Adapter HTTP settings do not reconfigure it, and close stops waiting without closing the injected source.

Providers no longer extend PAM Client's `CachedCloudCredentialProvider`. Code assigning providers to that base type, extending it to customize adapters, or testing its `instanceof` identity must migrate to the adapter's public provider, options, and structural query interface. The concrete builder type also belongs to the adapter now; use `ReturnType<typeof YourProvider.builder>` instead of importing a PAM builder type. Ordinary provider methods and cloud integration entry points retain their signatures.

## Examples and support

See [examples](examples) for CommonJS, ESM, and TypeScript samples. Report issues through [GitHub Issues](https://github.com/cloud-idaas/idaas-typescript-akless-alibabacloud-adapter/issues). Development instructions are in the repository's [contribution guide](https://github.com/cloud-idaas/idaas-typescript-akless-alibabacloud-adapter/blob/master/CONTRIBUTING.md).

## License

[Apache License 2.0](LICENSE).
