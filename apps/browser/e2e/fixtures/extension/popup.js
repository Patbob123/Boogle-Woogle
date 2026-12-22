chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
  document.getElementById('out').textContent = `active: ${tab.title}`
})
document.getElementById('open').onclick = () => chrome.tabs.create({ url: 'options.html' })
