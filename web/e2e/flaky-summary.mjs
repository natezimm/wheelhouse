import { appendFileSync } from 'node:fs';

// Lists the tests that failed and then passed on CI's one retry, in the job summary and as a
// warning on the run, so a flaky test is still seen and fixed rather than retried forever.
export default class FlakySummary {
  onBegin(config, suite) {
    this.suite = suite;
  }

  onEnd() {
    const flaky = this.suite
      .allTests()
      .filter((test) => test.outcome() === 'flaky')
      .map((test) =>
        [test.parent.project()?.name, `${test.location.file.split('/').slice(-2).join('/')}:${test.location.line}`, test.title]
          .filter(Boolean)
          .join(' › '),
      );
    if (!flaky.length) return;
    for (const name of flaky) console.log(`::warning title=Flaky browser test::${name} failed once and passed on retry`);
    const summary = process.env.GITHUB_STEP_SUMMARY;
    if (summary) {
      appendFileSync(summary, `### Flaky browser tests\n\nThese failed once and passed on retry. Fix them rather than relying on the retry.\n\n${flaky.map((name) => `- ${name}`).join('\n')}\n`);
    }
  }

  printsToStdio() {
    return false;
  }
}
