/** @type {import('jest').Config} */
module.exports = {
  preset: "ts-jest",
  testEnvironment: "node",
  roots: ["<rootDir>/tests"],
  testMatch: ["**/*.test.ts"],
  // The generator tests write a fixture to the OS temp folder; a CLI test starts ts-node.
  testTimeout: 60000,
};
