import type { ExpoConfig, ConfigContext } from "expo/config";

export default ({ config }: ConfigContext): ExpoConfig => {
  const apiUrl = process.env.EXPO_PUBLIC_API_URL?.trim() || "";
  const cognitoClientId = process.env.EXPO_PUBLIC_COGNITO_CLIENT_ID?.trim() || "";
  const cognitoRegion = process.env.EXPO_PUBLIC_COGNITO_REGION?.trim() || "us-east-1";
  const appDomain = process.env.EXPO_PUBLIC_APP_DOMAIN?.trim() || "labels.example.com";
  const easProjectId = process.env.EXPO_PUBLIC_EAS_PROJECT_ID?.trim();

  const intentFilters = (config.android?.intentFilters ?? []).map((filter) => {
    if (filter.action !== "VIEW") return filter;
    return {
      ...filter,
      data: (Array.isArray(filter.data) ? filter.data : []).map((d) => ({
        ...d,
        host: appDomain,
      })),
    };
  });

  const extra: Record<string, unknown> = {
    ...(config.extra ?? {}),
    apiUrl,
    cognitoClientId,
    cognitoRegion,
  };
  if (easProjectId) {
    extra.eas = { projectId: easProjectId };
  }

  return {
    ...config,
    name: config.name ?? "Smart Labels",
    slug: config.slug ?? "smart-labels",
    android: {
      ...(config.android ?? {}),
      intentFilters,
    },
    extra,
  };
};
