// CI lints every commit message with this file (.github/scripts/commitlint.sh). There are no git
// hooks, so nothing runs it locally.
export default {
  extends: ["@commitlint/config-conventional"],
};
