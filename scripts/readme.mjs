// Rebuilds README.md from data/projects.json. The GitHub workflow runs it after each change.
import { readFileSync, writeFileSync } from 'node:fs';
const file = JSON.parse(readFileSync('data/projects.json', 'utf8'));
const projects = file.projects || [];
const cell = s => String(s ?? '').replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/</g, '&lt;').replace(/\s*\n\s*/g, ' ');
const done = p => p.steps.filter(s => s.done).length;
const row = p => {
  const measured = p.results.filter(r => r.value).map(r => `${r.name}: ${r.value}`).join('; ');
  return `| ${[p.title, p.area, p.level, `${done(p)} of ${p.steps.length} steps`, measured || 'None yet'].map(cell).join(' | ')} |`;
};
const finished = projects.filter(p => p.steps.length && done(p) === p.steps.length).length;
const app = '[Open the app](https://meshalyafei.github.io/Electrical-Engineering-projects/)';
const summary = file.locked
  ? `The project list is locked with a password. ${app}`
  : `${finished} of ${projects.length} projects finished. ${app}

| Project | Area | Level | Progress | Measured results |
| --- | --- | --- | --- | --- |
${projects.map(row).join('\n')}`;
writeFileSync('README.md', `# Electrical engineering projects

${summary}

## Using the app

\`index.html\` is the app. It reads \`data/projects.json\`, and saving in the app commits to that file.

- Run it on a computer: \`python3 -m http.server\` in this folder, then open http://localhost:8000
- Save from the app: choose **Connect GitHub** and paste a [fine-grained token](https://github.com/settings/personal-access-tokens/new) limited to this repository, with **Contents: Read and write**.

This page is written by \`scripts/readme.mjs\` whenever the project data changes, so edit the data and not this file.
`);
