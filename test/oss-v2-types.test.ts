import type { CredentialsProvider as OfficialProvider } from '@alicloud/oss-v2';
import {
  IDaaSPamAklessCredentialFactory,
  type IDaaSPamAlibabaCloudCredentialsProvider,
  type OSSV2CredentialsProvider,
} from '../src';

// Type-check the real optional client contract without performing I/O.
function officialContract(provider: IDaaSPamAlibabaCloudCredentialsProvider): OfficialProvider {
  const view: OSSV2CredentialsProvider = provider.toOSSV2CredentialsProvider();
  return view;
}
function factoryContract(
  options: ConstructorParameters<typeof IDaaSPamAlibabaCloudCredentialsProvider>[0],
): OfficialProvider {
  return IDaaSPamAklessCredentialFactory.createOSSV2CredentialsProvider(options);
}
void officialContract;
void factoryContract;
