export const ApiEndpoints = {
  auth: {
    login: '/auth/login',
    register: '/auth/register',
    logout: '/auth/logout',
    refresh: '/auth/refresh',
    me: '/user',
  },
  sync: {
    pull: '/sync/pull',
    push: '/sync/push',
  },
} as const;
