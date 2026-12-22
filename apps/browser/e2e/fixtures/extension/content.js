chrome.runtime.sendMessage('hello', (answer) => {
  document.body.dataset.extension = answer
})
