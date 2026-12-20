// Says whether the Claude key in this shell is accepted right now.
//
// It looks up a model instead of sending a message, so the check itself uses
// no tokens. It can't see whether the account has credit left: that shows up
// as a "Claude key refused" warning from the build when a meal is sent.
import Anthropic from "@anthropic-ai/sdk";
try {
  const model = await new Anthropic().models.retrieve("claude-haiku-5-5");
  console.log("Key works:", model.id);
} catch (err) {
  if (err instanceof Anthropic.APIError) console.log(`Key refused (${err.status}): ${err.error?.error?.message ?? err.message}`);
  else throw err;
  process.exitCode = 1;
}
