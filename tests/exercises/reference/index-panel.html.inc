<template id="workbook-progress">
  <details class="progress-panel">
    <summary>Your progress…</summary>
    <p>Progress and solutions are saved in this browser.</p>
    <p><label><input type="checkbox" data-require-solution> Require a written solution before marking a problem done</label></p>
    <button type="button" data-export>Export progress</button>
    <button type="button" data-import>Import progress</button>
    <button type="button" data-export-solutions>Export solutions</button>
    <button type="button" data-clear>Clear</button>
    <input type="file" accept=".json,application/json" hidden>
    <p role="status"></p>
    <details id="ai-feedback" class="feedback-settings">
      <summary>AI feedback</summary>
      <div class="feedback-fields">
        <label>Provider
          <select data-feedback-provider><option value="anthropic">Anthropic</option><option value="openai">OpenAI</option></select>
        </label>
        <label>API key
          <input data-feedback-key type="password" autocomplete="off" spellcheck="false">
        </label>
        <label>Model
          <input data-feedback-model type="text" autocomplete="off" autocapitalize="none" spellcheck="false">
        </label>
      </div>
      <p><label><input type="checkbox" data-feedback-remember> Remember on this device</label></p>
      <button type="button" data-feedback-remove>Remove key</button>
      <span data-feedback-key-status role="status"></span>
      <p>Create a separate key for this site and set a low monthly spending limit with the provider.<br>
        Your key is sent only to the provider. Feedback requests also send your solution.</p>
    </details>
    <details class="progress-sync" hidden>
      <summary>Sync across devices</summary>
      <div data-sync-setup>
        <button type="button" data-sync-create>Create a sync code</button>
        <form data-sync-form>
          <label for="workbook-sync-code">Enter a code</label>
          <div>
            <input id="workbook-sync-code" name="code" type="text" maxlength="64"
                   autocomplete="off" autocapitalize="none" spellcheck="false" required>
            <button type="submit" name="submitCode">Connect</button>
          </div>
        </form>
      </div>
      <div data-sync-connected hidden>
        <div data-sync-code hidden>
          <p><code></code> <button type="button" data-sync-copy>Copy</button></p>
          <p>Enter the same code on your other devices. Anyone with the code can read and change your progress.</p>
        </div>
        <p>
          <button type="button" data-sync-reveal>Show sync code</button>
          <button type="button" data-sync-stop>Stop syncing on this device</button>
          <button type="button" data-sync-delete>Delete synced data</button>
        </p>
      </div>
      <p data-sync-status role="status"></p>
      <p><a href="#privacy">Privacy</a></p>
    </details>
  </details>
</template>
