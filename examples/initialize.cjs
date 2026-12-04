const { IDaaSCredentialProviderFactory } = require('@cloud-idaas/core-sdk');
const {
  createAlibabaCloudCredentialsProvider,
} = require('@cloud-idaas/akless-alibabacloud-adapter');

async function main() {
  await IDaaSCredentialProviderFactory.init();
  try {
    // Use 900 to 43200 whole seconds, subject to the RAM role MaxSessionDuration.
    // For the PAM default, call createAlibabaCloudCredentialsProvider(roleId).
    const provider = createAlibabaCloudCredentialsProvider(
      process.env.IDAAS_ROLE_EXTERNAL_ID || 'role-id',
      { durationSeconds: 1800 },
    );
    try {
      await provider.toAlibabaCloudCredential().getCredential();
    } finally {
      provider.close();
    }
  } finally {
    await IDaaSCredentialProviderFactory.close();
  }
}
main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'SDK call failed');
  process.exitCode = 1;
});
