chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  if (message === 'hello') {
    chrome.action.setBadgeText({ text: '7' })
    reply('worker says hi')
  }
})
