// Canvas Roll Call Attendance - Content Script

// Wrapped in an IIFE so popup.js can re-inject this file via chrome.scripting
// without top-level consts throwing "has already been declared"
(() => {
  // Roll Call cycles through these states, in this order, on each toggle click
  const STATUS_CYCLE = ['unmarked', 'present', 'absent', 'late'];

  const MAX_ATTEMPTS = 5;
  const RETRY_DELAY_MS = 500;
  const CLICK_POLL_MS = 50;
  const CLICK_TIMEOUT_MS = 2000;
  const STUDENT_DELAY_MS = 150;
  const UI_SETTLE_MS = 300;

  // Tab presses from the student name to "more", then from "more" to each badge.
  // Badges follow Roll Call's order: Tab count = position in the badge list + 3.
  // Keys must match the option values in popup.html.
  const MORE_TAB_COUNT = 1;
  const BADGE_TAB_COUNTS = {
    'Email / EE': 4,
    'Excused Absence': 5,
    'In-Person': 6,
    'Office Hours': 7,
    'Parent Square': 8,
    'Study Hall': 9,
    'Submission': 10,
    'Text': 11,
    'V2V': 12,
    'Zoom 1:1': 13
  };

  const TABBABLE_SELECTOR = 'a[href], button, input, select, textarea, [tabindex]';

  const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

  // Two overlapping runs would each click the same toggle and overshoot the target status
  let isRunning = false;

  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === "take_attendance") {
      if (isRunning) {
        sendResponse({ success: false, busy: true, message: "A run is already in progress" });
        return;
      }
      isRunning = true;
      runWithRetries(request.data, request.markAbsent, request.badge || '')
        .then(sendResponse)
        .finally(() => { isRunning = false; });
      return true; // Keep message channel open for async response
    }
  });

  async function runWithRetries(attendanceData, markAbsent, badge) {
    // Retry if the student list hasn't rendered yet (dynamic loading)
    let results;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      results = await processAttendance(attendanceData, markAbsent, badge);
      if (results.success) break;
      if (attempt < MAX_ATTEMPTS) await sleep(RETRY_DELAY_MS);
    }
    if (results.success) notifyPopup({ action: 'attendance_done', results });
    return results;
  }

  // Every frame answers the popup's message and only the first answer arrives,
  // so the frame holding the student list reports progress separately.
  // The popup may be closed, so delivery failures are ignored.
  function notifyPopup(message) {
    try {
      chrome.runtime.sendMessage(message).catch(() => {});
    } catch (e) {
      // Extension was reloaded; this copy of the script is orphaned
    }
  }

  function findStudentItems() {
    // Try multiple selectors that might match the student list
    const selectors = [
      '#student-list li',
      '.student-list-display li',
      'li.student',
      'li[class*="unmarked"]',
      'li[class*="has-avatar"]',
      '.student-toggle',
      '[class*="student-name"]'
    ];

    for (const selector of selectors) {
      const items = document.querySelectorAll(selector);
      if (items.length > 0) {
        console.log(`Canvas Attendance: Found ${items.length} elements with selector "${selector}"`);
        // For student-toggle or student-name, get the parent li
        if (selector.includes('toggle') || selector.includes('name')) {
          return Array.from(items).map(el => el.closest('li')).filter(Boolean);
        }
        return Array.from(items);
      }
    }
    return [];
  }

  // Extract everything we need from a student's li in one pass
  function parseStudentInfo(li) {
    let name = '';

    // Method 1: Get name from img alt attribute (most reliable based on actual HTML)
    const img = li.querySelector('img.student-pic, img[alt]');
    if (img && img.alt) {
      name = img.alt.trim();
    }

    // Method 2: Fallback to text content in student-name div
    if (!name) {
      const nameEl = li.querySelector('.student-name strong, .student-name');
      if (nameEl) name = nameEl.textContent.trim();
    }

    // Method 3: Check aria-label on buttons/links
    if (!name) {
      const ariaEl = li.querySelector('[aria-label*="about"]');
      if (ariaEl) {
        const match = ariaEl.getAttribute('aria-label').match(/about (.+)/i);
        if (match) name = match[1].trim();
      }
    }

    return {
      li,
      name,
      key: name.toLowerCase(),
      toggle: li.querySelector('.student-toggle, a[role="button"]')
    };
  }

  function getStatus(li) {
    return STATUS_CYCLE.find(status => li.classList.contains(status)) || 'unmarked';
  }

  async function processAttendance(attendanceData, markAbsent = false, badge = '') {
    // Log current frame location for debugging
    console.log("Canvas Attendance: Running in frame:", window.location.href);

    const students = findStudentItems().map(parseStudentInfo);

    if (students.length === 0) {
      console.log("Canvas Attendance: No student list found in frame:", window.location.href);
      return { success: false, message: "No student list found" };
    }

    console.log(`Canvas Attendance: Found ${students.length} students on page.`);
    notifyPopup({ action: 'attendance_started', studentCount: students.length });
    console.log("Canvas Attendance: Students found on page:", students.map(s => s.name).filter(Boolean));

    let matched = 0;
    const notFound = [];

    for (const entry of attendanceData) {
      const studentName = entry.name.toLowerCase().trim();
      const status = entry.status.toLowerCase();
      let found = false;

      for (const student of students) {
        if (!student.key) continue;

        // Check for match (exact or partial)
        const isMatch = student.key === studentName ||
          student.key.includes(studentName) ||
          studentName.includes(student.key) ||
          fuzzyMatch(student.key, studentName);
        if (!isMatch) continue;

        found = true;
        matched++;

        // markStudent is a no-op if the student already has this status
        if (await markStudent(student, status)) {
          console.log(`Canvas Attendance: Marked "${student.name}" as ${status}`);
        }
      }

      if (!found) {
        notFound.push(entry.name);
      }
    }

    console.log(`Canvas Attendance: Matched ${matched}/${attendanceData.length} students.`);
    if (notFound.length > 0) {
      console.log("Canvas Attendance: Not found:", notFound);
    }

    // Mark remaining unmarked students as absent if option is enabled
    let markedAbsent = 0;
    if (markAbsent) {
      const unmarkedStudents = students.filter(s => getStatus(s.li) === 'unmarked');
      console.log(`Canvas Attendance: Found ${unmarkedStudents.length} unmarked students to mark absent.`);

      for (const student of unmarkedStudents) {
        if (await markStudent(student, 'absent')) {
          markedAbsent++;
          console.log(`Canvas Attendance: Marked "${student.name || 'Unknown'}" as absent`);
        }
        // Space out students to avoid overwhelming the UI
        await sleep(STUDENT_DELAY_MS);
      }
    }

    // Apply the selected badge to present students only
    let badged = 0;
    if (badge) {
      const presentStudents = students.filter(s => getStatus(s.li) === 'present');
      console.log(`Canvas Attendance: Applying "${badge}" badge to ${presentStudents.length} present students.`);

      for (const student of presentStudents) {
        // Stop on the first failure rather than tabbing/clicking from an unknown state
        if (!student.li.isConnected) {
          console.warn("Canvas Attendance: Student list is no longer on the page; stopping badges.");
          break;
        }
        if (!(await applyBadge(student, badge))) break;
        badged++;
        console.log(`Canvas Attendance: Applied "${badge}" badge to "${student.name}"`);
        await sleep(STUDENT_DELAY_MS);
      }
    }

    return {
      success: true,
      matched: matched,
      total: attendanceData.length,
      notFound: notFound,
      markedAbsent: markedAbsent,
      badge: badge,
      badged: badged
    };
  }

  // Name -> Tab(1) -> Enter "more" -> Tab(n) -> Enter badge -> close menu
  async function applyBadge(student, badge) {
    const { toggle, name } = student;
    if (!toggle || !(badge in BADGE_TAB_COUNTS)) return false;

    // Focus (not click) the name: clicking it would cycle attendance status
    toggle.focus();
    const more = tabFrom(toggle, MORE_TAB_COUNT);
    if (!more) {
      console.warn(`Canvas Attendance: Could not tab from "${name}" to "more"`);
      return false;
    }
    more.click();

    // Wait for the badge menu to render
    if (!(await waitFor(() => findByLabel(document, badge)))) {
      console.warn(`Canvas Attendance: Badge menu for "${name}" did not open`);
      return false;
    }
    await sleep(UI_SETTLE_MS);

    // Count Tabs from wherever the menu put focus (or from "more" if it didn't move focus)
    const active = document.activeElement;
    const start = active && active !== document.body ? active : more;
    const option = findBadgeOption(start, badge);
    if (!option) {
      console.warn(`Canvas Attendance: Could not find "${badge}" badge for "${name}"`);
      return false;
    }
    option.click();
    await sleep(UI_SETTLE_MS);

    if (!(await closeBadgeMenu(option))) {
      console.warn(`Canvas Attendance: Badge menu for "${name}" did not close`);
      return false;
    }
    return true;
  }

  // Follow the Tab count, but confirm it landed on the badge; fall back to a
  // label search in case the menu order changes
  function findBadgeOption(start, badge) {
    const byTab = tabFrom(start, BADGE_TAB_COUNTS[badge]);
    if (byTab && labelMatches(byTab, badge)) return byTab;

    const byLabel = findByLabel(getFocusScope(start), badge);
    if (byLabel) {
      console.warn(`Canvas Attendance: Tab count landed on "${byTab ? labelOf(byTab) : 'nothing'}"; found "${badge}" by label instead`);
    }
    return byLabel;
  }

  // Close the menu so the next student's name is reachable again
  async function closeBadgeMenu(menuItem) {
    const scope = getFocusScope(menuItem);
    if (scope === document) return true; // Menu isn't a dialog, so nothing to close

    const closeButton = getTabbables(scope).find(el => /\b(close|done)\b/.test(labelOf(el)));
    if (closeButton) {
      closeButton.click();
    } else {
      scope.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    }
    return Boolean(await waitFor(() => !scope.isConnected || scope.getClientRects().length === 0));
  }

  // Synthetic Tab key events don't move focus, so emulate the browser's tab order
  function getTabbables(scope) {
    return Array.from(scope.querySelectorAll(TABBABLE_SELECTOR)).filter(el =>
      el.tabIndex >= 0 && !el.disabled && el.getClientRects().length > 0
    );
  }

  // Tab stays inside an open dialog, so count within it when focus is there
  function getFocusScope(el) {
    return (el && el.closest('[role="dialog"], [aria-modal="true"]')) || document;
  }

  function tabFrom(start, count) {
    const tabbables = getTabbables(getFocusScope(start));
    const index = tabbables.indexOf(start);
    if (index === -1) return null;
    const target = tabbables[(index + count) % tabbables.length];
    target.focus();
    return target;
  }

  function labelOf(el) {
    return `${el.getAttribute('aria-label') || ''} ${el.textContent}`.toLowerCase().trim();
  }

  // Ignore spacing/punctuation so "Email / EE" matches "Email/EE", "Zoom 1:1" matches "Zoom 1-1", etc.
  function normalizeLabel(text) {
    return text.toLowerCase().replace(/[^a-z0-9]/g, '');
  }

  function labelMatches(el, text) {
    return normalizeLabel(labelOf(el)).includes(normalizeLabel(text));
  }

  function findByLabel(scope, text) {
    return getTabbables(scope).find(el => labelMatches(el, text)) || null;
  }

  function clicksToReach(li, targetStatus) {
    const targetIndex = STATUS_CYCLE.indexOf(targetStatus);
    const currentIndex = STATUS_CYCLE.indexOf(getStatus(li));
    return (targetIndex - currentIndex + STATUS_CYCLE.length) % STATUS_CYCLE.length;
  }

  // Click the toggle until the li reaches the target status, recomputing the
  // clicks needed before each click so an outside change can't cause an overshoot.
  // Returns true if the student ends in the target status.
  async function markStudent(student, targetStatus) {
    const { li, toggle } = student;
    if (!toggle || !STATUS_CYCLE.includes(targetStatus)) return false;

    // Never more than one trip around the cycle
    for (let clicks = 0; clicks < STATUS_CYCLE.length - 1 && clicksToReach(li, targetStatus) > 0; clicks++) {
      const before = getStatus(li);
      toggle.click();
      // Wait for the UI to update so the next click lands on the new state
      if (!(await waitFor(() => getStatus(li) !== before))) {
        console.warn(`Canvas Attendance: Timed out waiting for "${student.name}" to leave ${before}`);
        return false;
      }
    }

    return getStatus(li) === targetStatus;
  }

  // Poll until condition() returns something truthy; returns it, or null on timeout
  async function waitFor(condition, timeoutMs = CLICK_TIMEOUT_MS) {
    for (let waited = 0; waited < timeoutMs; waited += CLICK_POLL_MS) {
      await sleep(CLICK_POLL_MS);
      const result = condition();
      if (result) return result;
    }
    return null;
  }

  function fuzzyMatch(str1, str2) {
    // Handle "Last, First" vs "First Last" format differences
    const parts1 = str1.split(/[,\s]+/).filter(p => p.length > 0);
    const parts2 = str2.split(/[,\s]+/).filter(p => p.length > 0);

    // Check if all parts of one name exist in the other
    const allParts1InParts2 = parts1.every(p1 =>
      parts2.some(p2 => p2.includes(p1) || p1.includes(p2))
    );
    const allParts2InParts1 = parts2.every(p2 =>
      parts1.some(p1 => p1.includes(p2) || p2.includes(p1))
    );

    return allParts1InParts2 || allParts2InParts1;
  }

  // Log that content script is loaded with frame info
  console.log("Canvas Attendance Extension: Content script loaded in:", window.location.href);
})();
