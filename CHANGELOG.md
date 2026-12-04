# Changelog

## 0.1.1-beta.0 (Unreleased)

- Use Core SDK and PAM Client 0.1.1-beta.0.

- Check STS validity on each OSS request and retry. Use HTTPS and V4 signing by default in OSS options.
- Add `presignOSSUrl` for V4 signing with a single STS snapshot during rotation.
- Require HTTPS for PAM, support `ALIBABA_CLOUD_ROLE_ARN`, and inherit the default Core factory's failure mode for STS refresh.

## 0.1.0-beta.5

- Use PAM Client 0.1.0-beta.5 with Core SDK 0.1.0-beta.4 for STS credentials.

## 0.1.0-beta.4

- Support optional STS session duration in seconds. Omit it to keep the PAM default.

## 0.1.0-beta.3

- Include this adapter repository name and build version in PAM STS User-Agent headers.
- Defer Alibaba Cloud credentials loading until client creation.
- Use Core SDK and PAM SDK 0.1.0-beta.3.

## 0.1.0-beta.2

- Publish a maintenance prerelease with no API changes.

## 0.1.0-beta.1

- Support renewable credentials for Alibaba Cloud OpenAPI, OSS, and SLS.
- Improve credential expiry checks, refresh behavior, and resource cleanup.
- Provide CommonJS/ESM packages, TypeScript declarations, and English/Chinese usage documentation.
