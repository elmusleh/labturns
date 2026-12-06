# Security Policy

## Supported Versions

Security fixes are applied to the `main` branch and deployed directly to production (`https://labturns.mawqiei.net`).

| Version | Supported |
| ------- | --------- |
| `main` (latest) | Yes |
| Older commits | No |

## Reporting a Vulnerability

Please **do not** report security vulnerabilities through public GitHub issues.

Instead, report them privately using GitHub's Private Vulnerability Reporting:

- **Preferred:** [Open a private security advisory](https://github.com/elmusleh/labturns/security/advisories/new) on this repository.
- **Alternative:** Use the operator contact listed on `https://labturns.mawqiei.net/impressum`.

When reporting, please include:
- A clear description of the issue and its potential impact.
- Steps to reproduce or a minimal proof of concept.
- Any affected routes, SQL functions, or RLS policies if known.

## What to Expect

- **Acknowledgement:** Usually within 48 hours (this is an independent student-maintained open-source project).
- **Disclosure:** Please allow reasonable time for a fix to be deployed before any public disclosure.
- **Testing rules:** Please test against a local instance (`npm run db:start`) rather than attempting automated scanning, brute-forcing, or data access against the live deployment.
