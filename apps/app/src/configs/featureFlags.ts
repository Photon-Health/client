export type FlagValues = {
  allow_sparse_invites: boolean;
};

export type FlagKeys = keyof FlagValues;

export const FEATURE_FLAG_DEFAULTS: FlagValues = {
  allow_sparse_invites: false
};
