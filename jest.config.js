const { transformIgnorePatterns } = require('jest-expo/jest-preset');

module.exports = {
  preset: 'jest-expo',
  roots: ['<rootDir>/test'],
  setupFilesAfterEnv: ['<rootDir>/test/setup.ts'],
  // The tests run the app against the real server, and Hono is published as ES modules only.
  transformIgnorePatterns: transformIgnorePatterns.map((pattern) => pattern.replace('(?!', '(?!hono|')),
};
