module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  testMatch: ['<rootDir>/services/__tests__/**/*.test.ts'],
  clearMocks: true,
};
