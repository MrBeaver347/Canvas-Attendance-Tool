document.addEventListener('DOMContentLoaded', () => {
  const fileInput = document.getElementById('csvInput');
  const fillBtn = document.getElementById('fillBtn');
  const statusDiv = document.getElementById('status');
  const markAbsentCheckbox = document.getElementById('markAbsent');
  const badgeSelect = document.getElementById('badgeSelect');
  let attendanceData = [];
  let listFound = false;

  // Remember the checkbox and badge between popup openings (otherwise the
  // checkbox silently resets to checked every time the popup reopens)
  const savedMarkAbsent = localStorage.getItem('markAbsent');
  if (savedMarkAbsent !== null) markAbsentCheckbox.checked = savedMarkAbsent === 'true';
  badgeSelect.value = localStorage.getItem('badge') || '';
  markAbsentCheckbox.addEventListener('change', () => {
    localStorage.setItem('markAbsent', markAbsentCheckbox.checked);
  });
  badgeSelect.addEventListener('change', () => {
    localStorage.setItem('badge', badgeSelect.value);
  });

  // Progress comes from the frame holding the student list (see content.js notifyPopup)
  chrome.runtime.onMessage.addListener((message) => {
    if (message.action === 'attendance_started') {
      listFound = true;
      statusDiv.textContent = `Found ${message.studentCount} students. Processing...`;
    } else if (message.action === 'attendance_done') {
      showResults(message.results);
    }
  });

  fileInput.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = function(event) {
        const text = event.target.result;
        attendanceData = parseCSV(text);
        
        if (attendanceData.length > 0) {
          fillBtn.disabled = false;
          statusDiv.innerHTML = `Ready to mark <strong>${attendanceData.length}</strong> students.`;
        } else {
          statusDiv.textContent = "No valid data found in CSV.";
          fillBtn.disabled = true;
        }
      };
      reader.readAsText(file);
    }
  });

  fillBtn.addEventListener('click', () => {
    statusDiv.textContent = "Processing...";
    listFound = false;
    // Prevent a second click from starting an overlapping run
    fillBtn.disabled = true;
    
    // Send data to the active tab (all frames)
    chrome.tabs.query({active: true, currentWindow: true}, (tabs) => {
      if (tabs.length === 0) return;
      const tabId = tabs[0].id;

      // Define the send function so we can reuse it for retries
      const sendMessage = (isRetry = false) => {
        chrome.tabs.sendMessage(tabId, {
          action: "take_attendance",
          data: attendanceData,
          markAbsent: markAbsentCheckbox.checked,
          badge: badgeSelect.value // "" means no badge
        }, (response) => {
          if (chrome.runtime.lastError) {
             const errMsg = chrome.runtime.lastError.message;
             
             // 1. AUTO-REPAIR: If script is missing, inject it and try again
             // We only try this once (!isRetry)
             if (!isRetry && errMsg.includes("Receiving end does not exist")) {
                 console.log("Script connection lost. Attempting manual injection...");
                 statusDiv.textContent = "Reconnecting to Canvas...";
                 
                 // Programmatically inject the content script
                 if (chrome.scripting) {
                   chrome.scripting.executeScript({
                     target: { tabId: tabId, allFrames: true },
                     files: ['content.js']
                   }, () => {
                     if (chrome.runtime.lastError) {
                        statusDiv.innerHTML = "Injection failed. Please REFRESH the page.";
                        fillBtn.disabled = false;
                     } else {
                        // Script injected! Retry sending the message after a short delay
                        // Increased to 500ms to allow script to initialize
                        setTimeout(() => sendMessage(true), 500);
                     }
                   });
                 } else {
                   statusDiv.textContent = "Error: Missing 'scripting' permission in manifest.";
                   fillBtn.disabled = false;
                 }
                 return;
             }

             // 2. Final Error Display (if retry failed or other error)
             console.error("Extension Error:", errMsg);
             fillBtn.disabled = false;
             if (errMsg.includes("Receiving end does not exist")) {
                 statusDiv.innerHTML = "<span style='color: #d93025; font-weight: bold;'>Connection Failed.</span><br><br>Please REFRESH the Canvas page.<br><small>If this persists, the extension cannot access this specific frame.</small>";
             } else {
                 statusDiv.textContent = "Error: " + errMsg;
             }
          } else if (response && response.success) {
             showResults(response);
          } else if (response && response.busy) {
             // A run started from an earlier popup is still going on the page
             statusDiv.textContent = "A previous run is still in progress. Wait for it to finish, then try again.";
             fillBtn.disabled = false;
          } else if (!listFound) {
             // A frame without the list answered first; only report it if no frame found one
             statusDiv.textContent = "No student list found. Open Roll Call and try again.";
             fillBtn.disabled = false;
          }
        });
      };

      // Start the process
      sendMessage(false);
    });
  });

  function showResults(results) {
    const lines = [
      `Matched: ${results.matched}/${results.total}`,
      `Marked absent: ${results.markedAbsent}`
    ];
    if (results.badge) {
      lines.push(`${results.badge} badges: ${results.badged}`);
    }

    statusDiv.replaceChildren(...lines.map(line => {
      const div = document.createElement('div');
      div.textContent = line;
      return div;
    }));
    fillBtn.disabled = false;
  }

  function parseCSV(text) {
    const lines = text.split('\n').filter(l => l.trim() !== '');
    const results = [];
    
    // Check for Zoom Header
    const firstLine = lines[0].toLowerCase();
    const isZoom = firstLine.includes('user name') && firstLine.includes('user email');
    
    const startIndex = isZoom ? 1 : 0;

    for (let i = startIndex; i < lines.length; i++) {
      const line = lines[i];
      // Regex to split by comma but ignore commas inside quotes
      const parts = line.split(/,(?=(?:(?:[^"]*"){2})*[^"]*$)/);
      
      if (parts.length >= 1) {
        let name = parts[0].trim().replace(/^"|"$/g, ''); // Remove quotes
        let status = 'present'; // Default for Zoom

        // Specific Zoom Logic
        if (isZoom) {
           // Name is in column 0
        } 
        // Manual Simple CSV Logic (Name, Status)
        else {
          if (parts.length >= 2) {
             status = parts[1].trim().toLowerCase().replace(/^"|"$/g, '');
          }
        }
        
        if (name) {
          // Clean up " - EVA" suffix or specific " - Student" suffixes
          name = name.replace(/ - EVA$/i, '').replace(/ - Student$/i, '');
          results.push({ name, status });
        }
      }
    }
    return results;
  }
});