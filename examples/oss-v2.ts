import { IDaaSCredentialProviderFactory } from '@cloud-idaas/core-sdk';
import { IDaaSPamAklessCredentialFactory } from '@cloud-idaas/akless-alibabacloud-adapter';
import { Client, HeadObject } from '@alicloud/oss-v2';

async function main() {
  await IDaaSCredentialProviderFactory.init();
  try {
    const credentials = IDaaSPamAklessCredentialFactory.createOSSV2CredentialsProvider(
      'role-external-id',
      { clientContext: IDaaSCredentialProviderFactory.getClientContext() },
    );
    try {
      const client = new Client({ region: 'cn-hangzhou', credentialsProvider: credentials });
      await client.send(new HeadObject({ bucket: 'your-bucket', key: 'your-object' }));
    } finally {
      credentials.close();
    }
  } finally {
    await IDaaSCredentialProviderFactory.close();
  }
}
main().catch(() => {
  console.error('OSS V2 example failed');
  process.exitCode = 1;
});
