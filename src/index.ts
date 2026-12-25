import type Credential from '@alicloud/credentials';
import {
  ConfigException,
  CredentialException,
  IDaaSCredentialProviderFactory,
  endpointUrl,
  type IDaaSClientConfig,
} from '@cloud-idaas/core-sdk';
import {
  type AklessProviderOptions,
  AklessProviderBuilder,
  RoleCredentialProvider,
  type ExpiringCredential,
  credentialExpiration,
} from './credential-provider';
import { credentialString } from './role-query';
export type { AklessProviderOptions } from './credential-provider';
export type { CloudAccountRoleAccessCredential, RoleCredentialSource } from './role-query';
import { SDK_VERSION } from './sdk-version';

/** Explicit role takes precedence over ALIBABA_CLOUD_ROLE_ARN. */
export type AlibabaCloudProviderOptions = Omit<AklessProviderOptions, 'roleExternalId'> & {
  roleExternalId?: string;
};

function resolveOptions(options: AlibabaCloudProviderOptions): AklessProviderOptions {
  let context = options.clientContext;
  let defaults: Readonly<IDaaSClientConfig> | undefined = context?.configuration;
  if (
    !options.pamClient &&
    !context &&
    (!options.developerApiEndpoint || !options.idaasInstanceId || !options.credentialProvider)
  ) {
    try {
      context = IDaaSCredentialProviderFactory.getClientContext();
      defaults = context.configuration;
    } catch (error) {
      // Let the role provider validate the role and duration before reporting an uninitialized factory.
      if (
        !(error instanceof ConfigException) ||
        error.errorCode !== 'IDaaSCredentialProviderFactoryNotInit'
      )
        throw error;
    }
  }
  const endpoint = options.developerApiEndpoint || defaults?.developerApiEndpoint;
  if (!options.pamClient && endpoint && endpointUrl(endpoint).protocol !== 'https:') {
    throw new ConfigException('PAM Developer API endpoint must use HTTPS', 'InvalidEndpoint');
  }
  return {
    ...options,
    clientContext: context,
    developerApiEndpoint: endpoint,
    roleExternalId: options.roleExternalId ?? process.env.ALIBABA_CLOUD_ROLE_ARN ?? '',
    cache: { ...options.cache, failureMode: options.cache?.failureMode ?? defaults?.failureMode },
  };
}

/** Alibaba Cloud STS snapshot; inherited expiration is ISO 8601. Never log secret fields. */
export interface AlibabaSessionCredentials extends ExpiringCredential {
  accessKeyId: string;
  accessKeySecret: string;
  securityToken: string;
  providerName: string;
}
/** Temporary credentials accepted by ali-oss; securityToken maps to stsToken at this boundary. */
export interface OSSSTSCredentials {
  accessKeyId: string;
  accessKeySecret: string;
  stsToken: string;
}
/** OSS V2 credentials with an independent expiration date, matching @alicloud/oss-v2. */
export interface OSSV2Credentials {
  accessKeyId: string;
  accessKeySecret: string;
  securityToken: string;
  expiration: Date;
}
/** Dynamic OSS V2 view; close also closes the underlying IDaaS provider. */
export interface OSSV2CredentialsProvider {
  getCredentials(): Promise<OSSV2Credentials>;
  close(): void;
}
/**
 * Initialization and refresh options verified with ali-oss 6.23.0; do not include an OSS service instance.
 * @remarks Initial fields are snapshots; refreshSTSToken reads the provider again. Call close after use.
 */
export interface OSSCredentialOptions extends OSSSTSCredentials {
  /** HTTPS and V4 signing defaults for an OSS client. */
  secure?: boolean;
  authorizationV4?: boolean;
  /** Returns a valid STS snapshot; rejects when refresh fails and cached credentials have expired. */
  refreshSTSToken: () => Promise<OSSSTSCredentials>;
  /** Refresh interval checked before OSS requests, in milliseconds. */
  refreshSTSTokenInterval: number;
  /** Closes the underlying IDaaS provider, leaving the caller-owned OSS client and shared injected resources open. */
  close(): void;
}
/**
 * Retrieves Alibaba Cloud STS through PAM for Credentials, SLS, and OSS integrations.
 * @remarks Supports Node.js 20/22/24; interfaces checked against @alicloud/credentials 2.4.7, ali-oss 6.23.0,
 * and @alicloud/log 1.2.6. Inherited getCredentials returns independent snapshots; close releases only owned
 * HTTP resources, leaving injected PAM, HTTP, and machine credential sources open.
 */
export class IDaaSPamAlibabaCloudCredentialsProvider extends RoleCredentialProvider<AlibabaSessionCredentials> {
  /**
   * Creates a fluent builder without I/O; retrieval starts on first use after build.
   * @returns A builder for the role, endpoints, and injected sources.
   */
  static builder(): AklessProviderBuilder<IDaaSPamAlibabaCloudCredentialsProvider> {
    const builder = new AklessProviderBuilder<IDaaSPamAlibabaCloudCredentialsProvider>(
      (options) => new IDaaSPamAlibabaCloudCredentialsProvider(options),
    );
    if (process.env.ALIBABA_CLOUD_ROLE_ARN)
      builder.roleExternalId(process.env.ALIBABA_CLOUD_ROLE_ARN);
    return builder;
  }
  /**
   * Creates an independent STS provider for a role without immediately fetching credentials.
   * @param options - Role override and optional PAM, HTTP, machine credential source, and cache options.
   * @throws ConfigException - The role or configuration is invalid, or the default factory required for missing options is not initialized.
   */
  constructor(options: AlibabaCloudProviderOptions = {}) {
    super(
      resolveOptions({ ...options }),
      (response) => {
        const token = response.alibabaCloudStsToken;
        if (!token)
          throw new CredentialException(
            'Response is missing alibabaCloudStsToken',
            'InvalidCredentialResponse',
          );
        return {
          accessKeyId: credentialString(token.accessKeyId, 'accessKeyId'),
          accessKeySecret: credentialString(token.accessKeySecret, 'accessKeySecret'),
          securityToken: credentialString(token.securityToken, 'securityToken'),
          expiration: new Date(credentialExpiration(response, token.expiration)).toISOString(),
          providerName: 'idaas_pam',
        };
      },
      `idaas-typescript-akless-alibabacloud-adapter/${SDK_VERSION}`,
    );
  }
  /** @returns The stable source identifier idaas_pam used by the official Credentials Provider protocol. */
  getProviderName(): string {
    return 'idaas_pam';
  }
  /**
   * Wraps this dynamic provider in an official @alicloud/credentials 2.4.7 client.
   * @returns An official Credential instance sharing the IDaaS cache; callers must still close this provider.
   */
  toAlibabaCloudCredential(): Credential {
    const CredentialConstructor: typeof Credential = require('@alicloud/credentials').default;
    return new CredentialConstructor(null, this);
  }
  /**
   * Adapts this provider to @alicloud/oss-v2 0.1.0 without a second cache or transport.
   * @returns A view sharing this provider; each read returns a fresh snapshot and Date.
   * Closing the view closes this provider, leaving borrowed upstream resources open.
   * @throws IDaaSException - Retrieval fails without usable credentials, or this provider is closed.
   */
  toOSSV2CredentialsProvider(): OSSV2CredentialsProvider {
    return {
      getCredentials: async () => {
        const value = await this.getCredentials();
        this.assertAvailable(value);
        return {
          accessKeyId: value.accessKeyId,
          accessKeySecret: value.accessKeySecret,
          securityToken: value.securityToken,
          expiration: new Date(value.expiration),
        };
      },
      close: () => this.close(),
    };
  }
  /**
   * Retrieves a credential snapshot and an asynchronous refresh callback for ali-oss initialization.
   * Use presignOSSUrl when generating V4 URLs with unpatched ali-oss 6.23.0.
   * @returns HTTPS/V4 options with a per-request refresh check; close also closes this provider.
   * @throws IDaaSException - PAM requests, credential parsing, or refresh fail without usable unexpired cached credentials.
   */
  async getOSSOptions(): Promise<OSSCredentialOptions> {
    const value = await this.getCredentials();
    this.assertAvailable(value);
    return this.ossOptions(value, async () => {
      const current = await this.getCredentials();
      this.assertAvailable(current);
      return toOSS(current);
    });
  }

  /**
   * Signs one OSS URL with an isolated STS snapshot. Construct a fresh signing client in the callback.
   * ali-oss 6.23.0 reads the key ID before its refresh callback and the secret and token afterwards.
   * @returns The URL only while the signing credentials are still valid.
   */
  async presignOSSUrl(sign: (options: OSSCredentialOptions) => Promise<string>): Promise<string> {
    const value = await this.getCredentials();
    this.assertAvailable(value);
    const url = await sign(
      this.ossOptions(value, async () => {
        this.assertAvailable(value);
        return Promise.resolve(toOSS(value));
      }),
    );
    this.assertAvailable(value);
    return url;
  }

  private ossOptions(
    value: AlibabaSessionCredentials,
    refreshSTSToken: OSSCredentialOptions['refreshSTSToken'],
  ): OSSCredentialOptions {
    return {
      ...toOSS(value),
      secure: true,
      authorizationV4: true,
      close: () => this.close(),
      refreshSTSToken,
      // ali-oss advances its interval before awaiting refresh. Consult our cache on every request, including retries.
      refreshSTSTokenInterval: 0,
    };
  }
}
function toOSS(value: AlibabaSessionCredentials): OSSSTSCredentials {
  return {
    accessKeyId: value.accessKeyId,
    accessKeySecret: value.accessKeySecret,
    stsToken: value.securityToken,
  };
}

/**
 * Creates an Alibaba Cloud/SLS dynamic credential provider without immediately fetching STS credentials.
 * @param roleOrOptions - Role external ID or options. Omit the role to use ALIBABA_CLOUD_ROLE_ARN.
 * @param options - Additional configuration when the first argument is a string; injected sources take precedence over the default factory.
 * @returns An independent provider; callers must call close after use to release only owned resources.
 * @throws ConfigException - The role or configuration is invalid, or the required default factory is not initialized.
 */
export function createAlibabaCloudCredentialsProvider(
  roleOrOptions?: string | AlibabaCloudProviderOptions,
  options: Omit<AklessProviderOptions, 'roleExternalId'> = {},
): IDaaSPamAlibabaCloudCredentialsProvider {
  return new IDaaSPamAlibabaCloudCredentialsProvider(
    typeof roleOrOptions === 'string'
      ? { ...options, roleExternalId: roleOrOptions }
      : (roleOrOptions ?? options),
  );
}
/** Alibaba Cloud beta adapter factories; do not create or manage OSS/SLS service clients. */
export class IDaaSPamAklessCredentialFactory {
  /** Convenience provider factory with the same arguments, lifecycle, and errors as the named factory. */
  static createAlibabaCloudCredentialsProvider = createAlibabaCloudCredentialsProvider;
  /** getCredentials integration for @alicloud/log 1.2.6; callers must close the returned provider. */
  static createSLSCredentialsProvider = createAlibabaCloudCredentialsProvider;
  /**
   * Creates a lazy OSS V2 provider with the same role and configuration rules as the generic factory.
   * @returns An independent OSS V2 view; call close after use. Requires Node 22+ for the official V2 client.
   * @throws ConfigException - The role or configuration is invalid, or the required factory is uninitialized.
   */
  static createOSSV2CredentialsProvider(
    roleOrOptions?: string | AlibabaCloudProviderOptions,
    options: Omit<AklessProviderOptions, 'roleExternalId'> = {},
  ): OSSV2CredentialsProvider {
    return createAlibabaCloudCredentialsProvider(
      roleOrOptions,
      options,
    ).toOSSV2CredentialsProvider();
  }
  /**
   * Creates an independent provider and retrieves ali-oss initialization and refresh options.
   * @param roleOrOptions - Role external ID or options. Omit the role to use ALIBABA_CLOUD_ROLE_ARN.
   * @param options - Additional configuration when the role is a string.
   * @returns Options with initial STS credentials and refreshSTSToken; call the returned close after use.
   * @throws IDaaSException - The configuration is invalid or the initial STS request fails.
   */
  static async createOSSCredentialOptions(
    roleOrOptions?: string | AlibabaCloudProviderOptions,
    options: Omit<AklessProviderOptions, 'roleExternalId'> = {},
  ): Promise<OSSCredentialOptions> {
    const provider = createAlibabaCloudCredentialsProvider(roleOrOptions, options);
    try {
      return await provider.getOSSOptions();
    } catch (error) {
      provider.close();
      throw error;
    }
  }
}
