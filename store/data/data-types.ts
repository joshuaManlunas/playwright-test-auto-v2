export type envTestData = {
  targetUrl: string;
  defaultUser: testUser;
  secondaryUser: testUser;
  globalTestUser: testUser;
};

export type testUser = {
  userId: string;
  password: string;
};
