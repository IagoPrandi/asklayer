import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';

try {
  const { values } = parseArgs({ options: { revision: { type: 'string' }, manifest: { type: 'string' },
    preview: { type: 'string' }, staged: { type: 'string' }, alias: { type: 'string' },
    'smoke-preview': { type: 'string' }, 'smoke-staged': { type: 'string' }, 'smoke-public': { type: 'string' },
    'logs-start': { type: 'string' }, 'logs-end': { type: 'string' }, 'logs-errors': { type: 'string' } } });
  if (!/^[a-f0-9]{7,64}$/.test(values.revision ?? '')) throw new Error('Informe --revision com o SHA da revisão.');
  for (const id of [values.preview, values.staged].filter(Boolean)) {
    if (!/^dpl_[a-zA-Z0-9]+$/.test(id)) throw new Error('ID de deployment inválido.');
  }
  const load = async file => JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  const receipt = { createdAt: new Date().toISOString(), revision: values.revision,
    preview: values.preview ?? null, staged: values.staged ?? null };
  if (values.manifest) {
    const manifest = await load(values.manifest);
    if (!/^[a-f0-9]{64}$/.test(manifest.sha256 ?? '')) throw new Error('Manifesto inválido.');
    receipt.manifestSha256 = manifest.sha256;
  }
  if (values.alias) {
    const alias = await load(values.alias);
    if (typeof alias.ok !== 'boolean' || !/^dpl_[a-zA-Z0-9]+$/.test(alias.actual ?? '') ||
        typeof alias.domain !== 'string' || typeof alias.checkedAt !== 'string') throw new Error('Recibo de domínio inválido.');
    receipt.alias = { domain: alias.domain, actual: alias.actual, ok: alias.ok, checkedAt: alias.checkedAt };
  }
  receipt.smoke = {};
  for (const mode of ['preview', 'staged', 'public']) {
    const file = values[`smoke-${mode}`];
    if (!file) continue;
    const report = await load(file);
    if (report.mode !== mode || !Number.isInteger(report.passed) || !Number.isInteger(report.failed) ||
        typeof report.startedAt !== 'string' || typeof report.finishedAt !== 'string') throw new Error('Relatório smoke inválido.');
    receipt.smoke[mode] = { passed: report.passed, failed: report.failed, startedAt: report.startedAt, finishedAt: report.finishedAt };
  }
  if ([values['logs-start'], values['logs-end'], values['logs-errors']].some(value => value !== undefined)) {
    const start = values['logs-start'];
    const end = values['logs-end'];
    const errors = values['logs-errors'];
    if (!start || !end || !Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end)) ||
        Date.parse(start) > Date.parse(end) || !/^\d+$/.test(errors ?? '')) throw new Error('Janela ou contagem de logs inválida.');
    receipt.logs = { start, end, errors: Number(errors), source: 'operator-provided' };
  }
  console.log(JSON.stringify(receipt, null, 2));
} catch (error) {
  console.error(error.constructor === Error && !error.code ? error.message : 'Falha ao ler argumentos ou relatórios.');
  process.exitCode = 1;
}
