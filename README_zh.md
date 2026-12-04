# IDaaS Alibaba Cloud Credentials Adapter

简体中文 | [English](README.md)

将 IDaaS PAM 临时凭证用于阿里云 OpenAPI、OSS 和 SLS 客户端。

## 环境与安装

支持 Node.js 20、22、24，JavaScript CommonJS/ESM 以及 TypeScript 4.7 及以上版本。本 SDK 用于 Node.js，不用于浏览器。请以 npm registry 中的实际可用版本为准；评估尚未发布的版本时，使用提供的安装包归档。

```sh
npm install @cloud-idaas/core-sdk@0.1.1-beta.0 @cloud-idaas/akless-alibabacloud-adapter@0.1.1-beta.0
```

## 使用

Factory 的 `durationSeconds` 接受 900–43200 的整数秒数。省略时由 PAM 决定有效期，实际可请求的上限取决于目标角色。阿里云使用 RAM 角色的 `MaxSessionDuration`。 使用默认值时调用 `createAlibabaCloudCredentialsProvider(roleId)`。

通过 CLOUD_IDAAS_CONFIG_PATH 或 ~/.cloud_idaas/client-config.json 配置 Core，提供 developerApiEndpoint 及已获 PAM 访问授权的身份，并替换示例标识。 将以下 ESM 示例保存为 `example.mjs`，通过 Node.js 运行。CommonJS 使用相同的具名导出和 `require`，异步调用放在 async 函数中。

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

## 集成说明

阿里云 OpenAPI 客户端使用 `toAlibabaCloudCredential()`，OSS 使用 `getOSSOptions()`，SLS 使用提供者的 `getCredentials()` 集成入口。请另行安装应用需要的官方服务客户端。

普通 OSS 请求可复用上例的客户端。使用 ali-oss 6.23.0 生成 V4 预签名 URL 时，在回调内创建签名客户端，确保 AccessKey ID、Secret 和会话令牌来自同一份 STS 凭据。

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

已有应用若直接在长期复用的 ali-oss 6.23.0 客户端上调用 `signatureUrlV4`，可通过包管理器给该依赖应用 [6.23.0 兼容补丁](patches/ali-oss-6.23.0-v4.patch)，让签名使用刷新后的 AccessKey ID。上面的回调示例可直接使用原版依赖。

PAM 端点必须使用 HTTPS。省略角色时从 `ALIBABA_CLOUD_ROLE_ARN` 读取。使用默认 Core 工厂时，STS 缓存继承工厂的失败策略，可通过 `cache.failureMode` 显式覆盖。

配置对象支持 `roleExternalId`、`developerApiEndpoint`、`idaasInstanceId` 和 `credentialProvider`。`httpConfiguration.userAgent` 定制发往 IDaaS 的请求；云服务请求遵循其官方客户端配置。

## 示例与支持

[examples](examples) 提供 CommonJS、ESM 和 TypeScript 示例。问题反馈请使用 [GitHub Issues](https://github.com/cloud-idaas/idaas-typescript-akless-alibabacloud-adapter/issues)，开发说明见源码仓库的[贡献指南](https://github.com/cloud-idaas/idaas-typescript-akless-alibabacloud-adapter/blob/master/CONTRIBUTING.md)。

## 许可证

[Apache License 2.0](LICENSE)。
