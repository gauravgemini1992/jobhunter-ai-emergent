// Shared helpers for the user-details tests (tests/users/*.test.mjs). TEST ONLY.
//
// The same helpers as the billing tests use (one throwaway mongod on 127.0.0.1:27018, a random database per run that is
// dropped at the end), re-exported so this folder does not have to reach into tests/billing from every file. Import it
// FIRST: it sets MONGO_URL / DB_NAME before any application module is loaded.
export * from '../billing/_helpers.mjs'
