import type { PostRule, PostRuleCheck, ToolOutput } from "../engine.ts";

// Scripted writes to YAML files (python str.replace, sed, heredoc) can corrupt
// quoting without any runtime error: the file parses for the shell pipeline,
// fails only for the consumer (GitHub: "Invalid workflow file"). A yq check
// right in the same call is cheap and catches it before anything is pushed.
// Matches on the command, never on the tool output: read-only calls routinely
// print .yml paths and output full of '>' (XML/JSON), which is no write.

const YQ_VALIDATE = /\byq\b/; // any yq call edits or validates the YAML properly (yq itself is a parser)
const REDIRECT_TO_YAML = />>?\s*[^\s;&|<>]*\.ya?ml\b/;
const TEE_YAML = /\btee\s+(?:-[a-zA-Z]+\s+)*[^\s|;&]*\.ya?ml\b/;
const SED_IN_PLACE = /\bsed\s+-[a-zA-Z]*i|\bsed\s+--in-place/;
const PYTHON = /\bpython3?\b/;
const YAML_FILE = /\.ya?ml\b/;

const NOTE =
  "pi-lint: this call wrote a YAML file without a `yq '.' <file>` validation in the same " +
  "command. Quoting damage from scripted replaces is invisible in the diff and surfaces as " +
  "an 'Invalid workflow file' only after the push. Append `&& yq '.' <file> > /dev/null` " +
  "(python-yq: filter first, no `eval`).";

export const yamlValidate: PostRule = {
  id: "warn.yaml-validate",
  description:
    "annotate bash calls that modify YAML files without validating them with yq in the same command",
  check: ({ toolName, command }: ToolOutput): PostRuleCheck => {
    if (toolName !== "bash" || !command) return null;
    if (YQ_VALIDATE.test(command)) return null;
    const writesYaml =
      REDIRECT_TO_YAML.test(command) ||
      TEE_YAML.test(command) ||
      (SED_IN_PLACE.test(command) && YAML_FILE.test(command)) ||
      (PYTHON.test(command) && YAML_FILE.test(command));
    if (!writesYaml) return null;
    if (
      PYTHON.test(command) &&
      !REDIRECT_TO_YAML.test(stripHeredocs(command)) &&
      !TEE_YAML.test(command) &&
      !(SED_IN_PLACE.test(command) && YAML_FILE.test(command)) &&
      !PYTHON_YAML_PATH.test(command)
    )
      return null;
    return { annotate: NOTE };
  },
};
