export default {
  testEnvironment: "node",
  setupFiles: ["<rootDir>/tests/setup.js"],

  // Every suite that touches the database spins up its OWN mongodb-memory-server, and a
  // few of them a replica set. At full parallelism 35 of those race for ports and CPU:
  // runs failed intermittently with `Port "34155" already in use`, and the interval-driven
  // billing suite starved. Halving the workers trades a couple of seconds of wall clock
  // for a suite that is actually trustworthy.
  maxWorkers: "50%",
};
