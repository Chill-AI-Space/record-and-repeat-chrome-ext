const $ = (sel) => document.querySelector(sel);

let state = { recording: false, executing: false };

// ===== INIT =====

document.addEventListener('DOMContentLoaded', async () => {
  const data = await chrome.storage.sync.get(['endpoint', 'llmApiKey']);
  if (data.endpoint) $('#endpoint').value = data.endpoint;
  if (data.llmApiKey) $('#llm-key').value = data.llmApiKey;

  chrome.runtime.sendMessage({ type: 'get-state' }, (resp) => {
    if (resp) {
      state.recording = resp.recording;
      state.executing = resp.executing;
      if (resp.stepCount) $('#step-count').textContent = `Steps: ${resp.stepCount}`;
      updateRecordUI();
      updateExecuteUI();
    }
  });
});

// ===== SETTINGS =====

$('#save-settings').addEventListener('click', () => {
  const endpoint = $('#endpoint').value.trim().replace(/\/+$/, '');
  const llmApiKey = $('#llm-key').value.trim();
  chrome.runtime.sendMessage({ type: 'save-settings', settings: { endpoint, llmApiKey } });
  chrome.storage.sync.set({ endpoint, llmApiKey });
  const btn = $('#save-settings');
  btn.textContent = 'Saved';
  setTimeout(() => (btn.textContent = 'Save'), 1200);
});

// ===== RECORD =====

$('#record-btn').addEventListener('click', () => {
  if (!state.recording) {
    chrome.runtime.sendMessage({ type: 'start-recording' }, (resp) => {
      if (resp?.ok) {
        state.recording = true;
        $('#step-count').textContent = 'Steps: 1';
        $('#record-result').classList.add('hidden');
        updateRecordUI();
      } else if (resp?.error) {
        $('#record-result').textContent = resp.error;
        $('#record-result').className = 'info error';
        $('#record-result').classList.remove('hidden');
      }
    });
  } else {
    chrome.runtime.sendMessage({ type: 'stop-recording' }, (resp) => {
      state.recording = false;
      updateRecordUI();
      if (resp) showRecordResult(resp);
    });
  }
});

// ===== EXECUTE =====

$('#toggle-json').addEventListener('click', (e) => {
  e.preventDefault();
  const ta = $('#flow-json');
  ta.classList.toggle('hidden');
  e.target.textContent = ta.classList.contains('hidden') ? 'paste JSON' : 'hide';
});

$('#execute-btn').addEventListener('click', () => {
  if (!state.executing) {
    const flowId = $('#flow-id').value.trim();
    const flowJson = $('#flow-json').value.trim();
    const parametersJson = $('#parameters').value.trim();

    let parameters;
    if (parametersJson) {
      try {
        parameters = JSON.parse(parametersJson);
      } catch {
        $('#exec-progress').textContent = 'Invalid parameters JSON';
        $('#exec-progress').className = 'info error';
        return;
      }
    }

    let msg;
    if (flowJson) {
      try {
        const parsed = JSON.parse(flowJson);
        const steps = parsed.steps || parsed;
        msg = { type: 'execute-flow', steps, parameters };
      } catch {
        $('#exec-progress').textContent = 'Invalid flow JSON';
        $('#exec-progress').className = 'info error';
        return;
      }
    } else if (flowId) {
      msg = { type: 'execute-flow', flowId, parameters };
    } else {
      $('#exec-progress').textContent = 'Enter a Flow ID or paste JSON';
      $('#exec-progress').className = 'info warning';
      return;
    }

    chrome.runtime.sendMessage(msg, (resp) => {
      if (resp?.ok) {
        state.executing = true;
        $('#exec-progress').textContent = `Starting... (${resp.stepCount} steps)`;
        $('#exec-progress').className = 'info';
        updateExecuteUI();
      } else if (resp?.error) {
        $('#exec-progress').textContent = resp.error;
        $('#exec-progress').className = 'info error';
      }
    });
  } else {
    chrome.runtime.sendMessage({ type: 'stop-execution' });
    state.executing = false;
    $('#exec-progress').textContent = 'Stopped';
    updateExecuteUI();
  }
});

// ===== LISTEN FOR BACKGROUND UPDATES =====

chrome.runtime.onMessage.addListener((msg) => {
  switch (msg.type) {
    case 'step-count':
      $('#step-count').textContent = `Steps: ${msg.count}`;
      break;
    case 'execution-progress':
      $('#exec-progress').textContent = `Step ${msg.current + 1} / ${msg.total}: ${msg.action || ''}`;
      $('#exec-progress').className = 'info';
      break;
    case 'execution-error':
      $('#exec-progress').textContent = `Error at step ${msg.stepIndex + 1}: ${msg.error}`;
      $('#exec-progress').className = 'info error';
      state.executing = false;
      updateExecuteUI();
      break;
    case 'execution-complete':
      $('#exec-progress').textContent = 'Complete!';
      $('#exec-progress').className = 'info success';
      state.executing = false;
      updateExecuteUI();
      break;
  }
});

// ===== UI HELPERS =====

function updateRecordUI() {
  const btn = $('#record-btn');
  if (state.recording) {
    btn.textContent = 'Stop Recording';
    btn.classList.add('recording');
  } else {
    btn.textContent = 'Start Recording';
    btn.classList.remove('recording');
  }
}

function updateExecuteUI() {
  const btn = $('#execute-btn');
  if (state.executing) {
    btn.textContent = 'Stop';
    btn.classList.add('executing');
  } else {
    btn.textContent = 'Execute';
    btn.classList.remove('executing');
  }
}

function showRecordResult(resp) {
  const el = $('#record-result');
  el.classList.remove('hidden');

  if (resp.saved && resp.id) {
    el.textContent = `Saved! Flow ID: ${resp.id}`;
    el.className = 'info success';
  } else if (resp.flow) {
    const json = JSON.stringify(resp.flow, null, 2);
    navigator.clipboard.writeText(json).catch(() => {});
    el.textContent = `${resp.flow.steps.length} steps recorded (copied to clipboard)`;
    el.className = 'info warning';
    if (resp.error) {
      el.textContent += ` — save failed: ${resp.error}`;
    }
  }
}
