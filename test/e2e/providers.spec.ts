/** Provider picker: local by default, hosted APIs with a key and a privacy notice. */
import { expect, test } from './extension';

test('Ollama is the default; picking a hosted API shows the notice and key field, and each provider keeps its key', async ({ context, extensionId }) => {
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/src/options/index.html`);
  const picker = options.getByLabel('Provider', { exact: true });
  await expect(picker).toHaveValue('ollama');
  await expect(options.getByTestId('cloud-notice')).toHaveCount(0);
  await expect(options.getByLabel('API key')).toHaveCount(0);

  await picker.selectOption('deepseek');
  await expect(options.getByTestId('cloud-notice')).toContainText('DeepSeek API');
  await expect(options.getByLabel('Base URL')).toHaveValue('https://api.deepseek.com/v1');
  await expect(options.getByRole('link', { name: 'Get a key ↗' })).toHaveAttribute('href', 'https://platform.deepseek.com/api_keys');
  await options.getByLabel('API key').fill('sk-deepseek');

  await picker.selectOption('anthropic');
  await expect(options.getByLabel('Base URL')).toHaveValue('https://api.anthropic.com');
  await expect(options.getByLabel('API key')).toHaveValue('');
  await options.getByLabel('API key').fill('sk-ant');

  await picker.selectOption('deepseek');
  await expect(options.getByLabel('API key')).toHaveValue('sk-deepseek');
  await options.getByRole('button', { name: 'Save' }).click();
  await expect(options.getByText('Saved')).toBeVisible();
  await options.reload();
  await expect(options.getByLabel('Provider', { exact: true })).toHaveValue('deepseek');
  await expect(options.getByLabel('API key')).toHaveValue('sk-deepseek');

  // Back to local: no notice.
  await options.getByLabel('Provider', { exact: true }).selectOption('lmstudio');
  await expect(options.getByTestId('cloud-notice')).toHaveCount(0);
});
