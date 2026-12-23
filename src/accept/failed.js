// From truexit's scan.js. Deliberately narrow: summaries that only a failing run prints.
const FAILURE = [
  /^\s*(?:Tests?|Test Suites|Test Files):?\s+(?:.*\s)?[1-9]\d* failed\b/m, // jest, vitest
  /^=+ .*\b[1-9]\d* (?:failed|errors?)\b.* =+$/m,                          // pytest
  /^\s*[1-9]\d* failing$/m,                                                // mocha
  /^(?:# |ℹ )fail [1-9]\d*$/m,                                             // node --test
  /^test result: FAILED\b/m, /^error: could not compile\b/m,               // cargo
  /^FAIL\t\S+/m,                                                           // go test
  /\berror TS\d+:/, /^Found [1-9]\d* errors?\b/m,                          // tsc, ruff, mypy
  /\berror (?:CS|MSB|NU)\d+:/, /^Build FAILED\.$/m,                        // dotnet
  /^(?:\[ERROR\] )?BUILD FAILURE$/m, /^BUILD FAILED\b/m,                   // maven, gradle
  /^✖ [1-9]\d* problems? \([1-9]\d* errors?/m,                             // eslint
  /^npm (?:ERR!|error) (?:code|Test failed|Lifecycle script)/m,
  /^make(?:\[\d+\])?: \*\*\* /m,
  /^FAILED \((?:failures|errors)=/m,                                       // unittest
];

export const looksFailed = (text) => FAILURE.some((re) => re.test(text));
