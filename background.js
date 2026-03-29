// ===== STATE =====

let recording = { active: false, tabId: null, steps: [], startUrl: '' };
let executing = {
  active: false,
  tabId: null,
  steps: [],
  currentStep: 0,
  lastStarted: -1,
  flowId: '',
};
let settings = { endpoint: '', llmApiKey: '' };

// Load settings on startup
chrome.storage.sync.get(['endpoint', 'llmApiKey'], (data) => {
  if (data.endpoint) settings.endpoint = data.endpoint;
  if (data.llmApiKey) settings.llmApiKey = data.llmApiKey;
});

// ===== LLM FALLBACK =====

async function callLlm(domMd, find) {
  if (!settings.llmApiKey) return null;

  const findDesc = Object.entries(find)
    .filter(([, v]) => v)
    .filter(([k]) => !['selector', 'xpath'].includes(k))
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n');

  const prompt = `You are helping a browser automation tool find an element on a web page.

The element was originally described as:
${findDesc}

The page content (interactive elements list):
${domMd}

Return ONLY a CSS selector that uniquely matches the intended element. No explanation, no markdown fences. If the element doesn't exist on the page, return exactly: NOT_FOUND`;

  try {
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${settings.llmApiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
      }
    );
    if (!resp.ok) return null;
    const data = await resp.json();
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (!text || text === 'NOT_FOUND') return null;
    return { selector: text.replace(/```/g, '').trim() };
  } catch (e) {
    return null;
  }
}

// ===== MESSAGE ROUTER =====

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  switch (msg.type) {
    case 'start-recording':
      handleStartRecording(sendResponse);
      return true;

    case 'stop-recording':
      handleStopRecording(sendResponse);
      return true;

    case 'step-captured':
      if (recording.active) {
        recording.steps.push(msg.step);
        broadcast({ type: 'step-count', count: recording.steps.length });
      }
      sendResponse({ ok: true });
      break;

    case 'llm-fallback':
      callLlm(msg.domMd, msg.find).then(result => sendResponse(result || {}));
      return true;

    case 'execute-flow':
      handleExecuteFlow(msg, sendResponse);
      return true;

    case 'stop-execution':
      executing.active = false;
      if (executing.tabId) {
        chrome.tabs.sendMessage(executing.tabId, { type: 'stop-execution' }).catch(() => {});
      }
      chrome.action.setBadgeText({ text: '' });
      sendResponse({ ok: true });
      break;

    case 'content-loaded':
      handleContentLoaded(sender, sendResponse);
      return true;

    case 'step-started':
      executing.lastStarted = msg.index;
      broadcast({ type: 'execution-progress', current: msg.index, total: executing.steps.length, action: msg.action });
      sendResponse({ ok: true });
      break;

    case 'step-done':
      executing.currentStep = msg.index + 1;
      sendResponse({ ok: true });
      break;

    case 'execution-error':
      broadcast({ type: 'execution-error', stepIndex: msg.stepIndex, error: msg.error });
      executing.active = false;
      chrome.action.setBadgeText({ text: '' });
      sendResponse({ ok: true });
      break;

    case 'execution-complete':
      executing.active = false;
      chrome.action.setBadgeText({ text: '' });
      broadcast({ type: 'execution-complete' });
      sendResponse({ ok: true });
      break;

    case 'get-state':
      sendResponse({
        recording: recording.active,
        executing: executing.active,
        stepCount: recording.steps.length,
        settings,
      });
      break;

    case 'save-settings':
      settings = { ...settings, ...msg.settings };
      sendResponse({ ok: true });
      break;
  }
});

// ===== RECORDING =====

async function handleStartRecording(sendResponse) {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) {
      sendResponse({ error: 'No active tab' });
      return;
    }

    recording = {
      active: true,
      tabId: tab.id,
      steps: [{ action: 'navigate', url: tab.url, title: tab.title, timestamp: Date.now() }],
      startUrl: tab.url,
    };

    chrome.action.setBadgeText({ text: 'REC' });
    chrome.action.setBadgeBackgroundColor({ color: '#e53e3e' });

    chrome.tabs.sendMessage(tab.id, { type: 'start-recording' }, () => {
      if (chrome.runtime.lastError) {
        // Content script not ready — inject it
        chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] }, () => {
          chrome.tabs.sendMessage(tab.id, { type: 'start-recording' });
        });
      }
    });

    sendResponse({ ok: true, tabId: tab.id });
  } catch (err) {
    sendResponse({ error: err.message });
  }
}

async function handleStopRecording(sendResponse) {
  if (!recording.active) {
    sendResponse({ error: 'Not recording' });
    return;
  }

  chrome.tabs.sendMessage(recording.tabId, { type: 'stop-recording' }).catch(() => {});
  chrome.action.setBadgeText({ text: '' });

  const flow = {
    steps: recording.steps,
    metadata: {
      startUrl: recording.startUrl,
      recordedAt: new Date().toISOString(),
      stepCount: recording.steps.length,
    },
  };

  recording.active = false;

  // Send to endpoint if configured
  if (settings.endpoint) {
    try {
      const resp = await fetch(`${settings.endpoint}/flows`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(flow),
      });
      const data = await resp.json();
      sendResponse({ ok: true, flow, saved: true, id: data.id });
    } catch (err) {
      sendResponse({ ok: true, flow, saved: false, error: err.message });
    }
  } else {
    sendResponse({ ok: true, flow, saved: false });
  }
}

// ===== EXECUTION =====

// ===== PARAMETER SUBSTITUTION =====

function substituteInStep(step, params) {
  if (!params || !Object.keys(params).length) return step;

  const str = JSON.stringify(step);
  let substituted = str;

  for (const [key, value] of Object.entries(params)) {
    const regex = new RegExp(`\\{\\{${key}\\}\\}`, 'g');
    substituted = substituted.replace(regex, value);
  }

  try {
    return JSON.parse(substituted);
  } catch (e) {
    console.error('Failed to parse substituted step:', e);
    return step; // fallback to original
  }
}

// ===== EXECUTION =====

async function handleExecuteFlow(msg, sendResponse) {
  const { flowId, steps: directSteps, parameters: runtimeParams } = msg;
  let flow;
  let steps;

  if (directSteps) {
    steps = Array.isArray(directSteps) ? directSteps : directSteps.steps || [];
  } else if (flowId && settings.endpoint) {
    try {
      const resp = await fetch(`${settings.endpoint}/flows/${flowId}`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      flow = await resp.json();
      steps = flow.steps;
    } catch (err) {
      sendResponse({ error: `Failed to fetch flow: ${err.message}` });
      return;
    }
  } else {
    sendResponse({ error: flowId ? 'No endpoint configured' : 'No flow ID or steps provided' });
    return;
  }

  if (!steps || !steps.length) {
    sendResponse({ error: 'Flow has no steps' });
    return;
  }

  // Merge parameters: flow.parameters (defaults) + runtimeParams (overrides)
  const params = {
    ...(flow?.parameters || {}),
    ...(runtimeParams || {}),
  };

  // Substitute parameters in all steps
  const substitutedSteps = steps.map(step => substituteInStep(step, params));

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) {
    sendResponse({ error: 'No active tab' });
    return;
  }

  executing = {
    active: true,
    tabId: tab.id,
    steps: substitutedSteps,
    currentStep: 0,
    lastStarted: -1,
    flowId: flowId || '',
  };

  chrome.action.setBadgeText({ text: '▶' });
  chrome.action.setBadgeBackgroundColor({ color: '#4A90D9' });

  // If first step is navigate, do it from background
  if (substitutedSteps[0]?.action === 'navigate' && substitutedSteps[0].url) {
    executing.currentStep = 1;
    await chrome.tabs.update(tab.id, { url: substitutedSteps[0].url });
    // Content script will pick up remaining steps when page loads
  } else {
    // Tell content script to start executing
    chrome.tabs.sendMessage(tab.id, { type: 'execute-steps', steps: substitutedSteps, startFrom: 0 }, () => {
      if (chrome.runtime.lastError) {
        chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] }, () => {
          chrome.tabs.sendMessage(tab.id, { type: 'execute-steps', steps: substitutedSteps, startFrom: 0 });
        });
      }
    });
  }

  sendResponse({ ok: true, stepCount: substitutedSteps.length });
}

// ===== NAVIGATION HANDLING =====

function handleContentLoaded(sender, sendResponse) {
  const tabId = sender.tab?.id;

  // Recording: track navigation
  if (recording.active && tabId === recording.tabId) {
    recording.steps.push({
      action: 'navigate',
      url: sender.tab.url,
      title: sender.tab.title,
      timestamp: Date.now(),
    });
    broadcast({ type: 'step-count', count: recording.steps.length });
    sendResponse({ recording: true });
    return;
  }

  // Executing: resume on new page
  if (executing.active && tabId === executing.tabId) {
    // If a step was started but not completed, it likely caused this navigation
    if (executing.lastStarted >= executing.currentStep) {
      executing.currentStep = executing.lastStarted + 1;
    }

    // Skip navigate steps (they happen naturally from clicks)
    while (
      executing.currentStep < executing.steps.length &&
      executing.steps[executing.currentStep].action === 'navigate'
    ) {
      executing.currentStep++;
    }

    if (executing.currentStep < executing.steps.length) {
      sendResponse({
        executing: true,
        steps: executing.steps,
        startFrom: executing.currentStep,
      });
    } else {
      // All steps done
      executing.active = false;
      chrome.action.setBadgeText({ text: '' });
      broadcast({ type: 'execution-complete' });
      sendResponse({});
    }
    return;
  }

  sendResponse({});
}

// ===== HELPERS =====

function broadcast(msg) {
  chrome.runtime.sendMessage(msg).catch(() => {});
}
