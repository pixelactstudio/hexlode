# Contributing

Bug reports and ideas are welcome as [issues](https://github.com/pixelactstudio/hexlode/issues/new/choose).
Open an issue before a large change, so nobody writes code that will not be merged.

## Pull requests

- Read [AGENTS.md](./AGENTS.md): the layout, the code rules and the testing rules.
  [idea.md](./idea.md) owns the product scope, [CONTEXT.md](./CONTEXT.md) the vocabulary and
  [docs/adr/](./docs/adr/) the decisions.
- Checks run only in CI. The repository has no git hooks, and you do not need to run anything
  locally: push your branch and open a pull request. On branches of this repository CI also formats,
  fixes lint, regenerates files and refreshes the lockfiles, then commits the result. On a fork it
  cannot push, so run the script a failing check names.
- Use [Conventional Commits](https://www.conventionalcommits.org) for commit messages and the pull
  request title.
- Test what you change, and keep the change to one subject.

Contributions are accepted under the [Apache License 2.0](./LICENSE). Everyone taking part follows
the [code of conduct](./CODE_OF_CONDUCT.md).
