    const themeToggle = document.getElementById("themeToggle");
    function applyTheme(theme) {
      document.documentElement.dataset.theme = theme;
      try { localStorage.setItem("hh-theme", theme); } catch (e) {}
      if (themeToggle) {
        themeToggle.textContent = theme === "dark" ? "Light" : "Dark";
        themeToggle.setAttribute("aria-pressed", theme === "dark" ? "true" : "false");
      }
    }
    const initialTheme = document.documentElement.dataset.theme
      || (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    applyTheme(initialTheme);
    if (themeToggle) themeToggle.addEventListener("click", () => applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark"));
    const list = document.getElementById("tasks");
    const status = document.getElementById("status");
    const authStatus = document.getElementById("authStatus");
    const householdRow = document.getElementById("householdRow");
    const householdSelect = document.getElementById("household");
    const signin = document.getElementById("signin");
    const signoutForm = document.getElementById("signoutForm");
    const addForm = document.getElementById("addForm");
    const filters = document.getElementById("filters");
    const titleInput = document.getElementById("title");
    const assigneeSelect = document.getElementById("assignee");
    const dueInput = document.getElementById("due");
    const prioritySelect = document.getElementById("priority");
    const recurrenceSelect = document.getElementById("recurrence");
    const filterAssignee = document.getElementById("filterAssignee");
    const filterStatus = document.getElementById("filterStatus");
    const filterPriority = document.getElementById("filterPriority");
    const filterDue = document.getElementById("filterDue");
    const newHouseholdBtn = document.getElementById("newHouseholdBtn");
    const settingsSection = document.getElementById("settingsSection");
    const settingsForm = document.getElementById("settingsForm");
    const settingsName = document.getElementById("settingsName");
    const settingsCurrency = document.getElementById("settingsCurrency");
    const settingsTz = document.getElementById("settingsTz");
    const settingsWeekStart = document.getElementById("settingsWeekStart");
    const exportBtn = document.getElementById("exportBtn");
    const exportCsvBtn = document.getElementById("exportCsvBtn");
    const membersSection = document.getElementById("membersSection");
    const membersBody = document.getElementById("membersBody");
    const inviteForm = document.getElementById("inviteForm");
    const inviteEmail = document.getElementById("inviteEmail");
    const inviteRole = document.getElementById("inviteRole");
    const inviteResult = document.getElementById("inviteResult");
    const budgetSection = document.getElementById("budgetSection");
    const expenseForm = document.getElementById("expenseForm");
    const expenseAmount = document.getElementById("expenseAmount");
    const expenseCategory = document.getElementById("expenseCategory");
    const expenseDate = document.getElementById("expenseDate");
    const expensePayer = document.getElementById("expensePayer");
    const budgetSummary = document.getElementById("budgetSummary");
    const budgetAlerts = document.getElementById("budgetAlerts");
    const billReminderList = document.getElementById("billReminderList");
    const limitForm = document.getElementById("limitForm");
    const limitCategory = document.getElementById("limitCategory");
    const budgetMonth = document.getElementById("budgetMonth");
    const monthPrev = document.getElementById("monthPrev");
    const monthNext = document.getElementById("monthNext");
    const limitAmount = document.getElementById("limitAmount");
    const limitList = document.getElementById("limitList");
    const expenseList = document.getElementById("expenseList");
    const balanceList = document.getElementById("balanceList");
    const settleForm = document.getElementById("settleForm");
    const settleFrom = document.getElementById("settleFrom");
    const settleTo = document.getElementById("settleTo");
    const settleAmount = document.getElementById("settleAmount");
    const settleDate = document.getElementById("settleDate");
    const settlementList = document.getElementById("settlementList");
    const budgetStatus = document.getElementById("budgetStatus");
    const inventorySection = document.getElementById("inventorySection");
    const inventoryList = document.getElementById("inventoryList");
    const inventoryForm = document.getElementById("inventoryForm");
    const invName = document.getElementById("invName");
    const invQty = document.getElementById("invQty");
    const invUnit = document.getElementById("invUnit");
    const invLocation = document.getElementById("invLocation");
    const invExpiry = document.getElementById("invExpiry");
    const invThreshold = document.getElementById("invThreshold");
    const shoppingList = document.getElementById("shoppingList");
    const seedLowStockBtn = document.getElementById("seedLowStockBtn");
    const inventoryStatus = document.getElementById("inventoryStatus");
    const calendarSection = document.getElementById("calendarSection");
    const calendarList = document.getElementById("calendarList");
    const calendarForm = document.getElementById("calendarForm");
    const calTitle = document.getElementById("calTitle");
    const calStart = document.getElementById("calStart");
    const calEnd = document.getElementById("calEnd");
    const calAllDay = document.getElementById("calAllDay");
    const calRecurrence = document.getElementById("calRecurrence");
    const calRemind = document.getElementById("calRemind");
    const reminderList = document.getElementById("reminderList");
    const calendarStatus = document.getElementById("calendarStatus");
    const notificationsSection = document.getElementById("notificationsSection");
    const notificationList = document.getElementById("notificationList");
    const notificationStatus = document.getElementById("notificationStatus");
    const notifUnread = document.getElementById("notifUnread");
    const notifReadAllBtn = document.getElementById("notifReadAllBtn");
    const expenseRecurrence = document.getElementById("expenseRecurrence");
    const expenseRemind = document.getElementById("expenseRemind");

    let HID = null;
    let MYSUB = null;
    let MEMBERS = [];
    let HOUSEHOLDS = [];
    let CATEGORIES = [];
    let EXPENSES = [];
    let BUDGET_MONTH = new Date().toISOString().slice(0, 7);
    const HOUSEHOLD_KEY = "hh.household";

    function labelFor(userId) {
      return userId === MYSUB ? "You" : userId;
    }

    function savedHousehold() {
      try {
        return localStorage.getItem(HOUSEHOLD_KEY);
      } catch {
        return null;
      }
    }

    function saveHousehold(id) {
      try {
        localStorage.setItem(HOUSEHOLD_KEY, id);
      } catch {
        // Storage can be unavailable; the in-memory selection still works.
      }
    }

    function householdLabel(h) {
      const base = `${h.name} (${h.role})`;
      return h.id.startsWith("personal-") ? base : `${base} · ${h.id.slice(0, 6)}`;
    }

    function populateHouseholds() {
      householdSelect.replaceChildren();
      for (const h of HOUSEHOLDS) {
        const option = document.createElement("option");
        option.value = h.id;
        option.textContent = householdLabel(h);
        householdSelect.append(option);
      }
      householdSelect.value = HID;
      householdRow.hidden = HOUSEHOLDS.length <= 1;
    }

    function addMemberOption(select, label, value) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      option.dataset.member = "1";
      select.append(option);
    }

    function populateMembers() {
      for (const select of [assigneeSelect, filterAssignee, expensePayer, settleFrom, settleTo]) {
        for (const option of select.querySelectorAll("option[data-member]")) option.remove();
      }
      for (const m of MEMBERS) {
        const label = labelFor(m.user_id);
        addMemberOption(assigneeSelect, label, m.user_id);
        addMemberOption(filterAssignee, label, m.user_id);
        addMemberOption(expensePayer, label, m.user_id);
        addMemberOption(settleFrom, label, m.user_id);
        addMemberOption(settleTo, label, m.user_id);
      }
      if (!expensePayer.value) expensePayer.value = MYSUB || "";
      if (!settleFrom.value) settleFrom.value = MYSUB || "";
      if (!settleTo.value || settleTo.value === settleFrom.value) {
        const other = MEMBERS.find((m) => m.user_id !== settleFrom.value);
        settleTo.value = other ? other.user_id : "";
      }
      // A one-member household has nobody to settle with.
      settleForm.hidden = MEMBERS.length < 2;
    }

    function isOwner() {
      const h = HOUSEHOLDS.find((x) => x.id === HID);
      return !!(h && h.role === "owner");
    }

    function renderMembers() {
      membersBody.replaceChildren();
      for (const m of MEMBERS) {
        const tr = document.createElement("tr");
        const nameTd = document.createElement("td");
        nameTd.textContent = labelFor(m.user_id);
        const roleTd = document.createElement("td");
        roleTd.textContent = m.role;
        const actionsTd = document.createElement("td");
        if (isOwner() && m.user_id !== MYSUB) {
          const roleSelect = document.createElement("select");
          roleSelect.setAttribute("aria-label", "Role");
          for (const r of ["owner", "member", "guest"]) {
            const o = document.createElement("option");
            o.value = r;
            o.textContent = r;
            if (r === m.role) o.selected = true;
            roleSelect.append(o);
          }
          roleSelect.addEventListener("change", () => changeRole(m.user_id, roleSelect.value, roleSelect));
          const removeBtn = document.createElement("button");
          removeBtn.type = "button";
          removeBtn.textContent = "Remove";
          removeBtn.addEventListener("click", () => removeMember(m.user_id, removeBtn));
          actionsTd.append(roleSelect, removeBtn);
        }
        tr.append(nameTd, roleTd, actionsTd);
        membersBody.append(tr);
      }
      membersSection.hidden = !HID;
    }

    function populateSettings() {
      const h = (HOUSEHOLDS || []).find((x) => x.id === HID);
      if (!h) return;
      settingsName.value = h.name || "";
      settingsCurrency.value = h.currency || "";
      settingsTz.value = h.timezone || "UTC";
      settingsWeekStart.value = h.week_start || "monday";
    }

    async function loadMembers() {
      const res = await fetch(`/api/households/${HID}/members`);
      const data = await res.json().catch(() => ({}));
      MEMBERS = data.members || [];
      populateMembers();
      renderMembers();
      populateSettings();
      settingsSection.hidden = !HID || !isOwner();
    }

    async function changeRole(userId, role, select) {
      status.textContent = "";
      if (select) select.disabled = true;
      try {
        const res = await fetch(`/api/households/${HID}/members/${encodeURIComponent(userId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ role }),
        });
        if (!res.ok) {
          status.textContent = "Failed to change role.";
          status.className = "error";
          return;
        }
        await loadMembers();
      } catch {
        status.textContent = "Failed to change role.";
        status.className = "error";
      } finally {
        if (select) select.disabled = false;
      }
    }

    async function removeMember(userId, btn) {
      if (!confirm(`Remove ${labelFor(userId)}?`)) return;
      status.textContent = "";
      await withLoading(btn, "Removing…", async () => {
        try {
          const res = await fetch(`/api/households/${HID}/members/${encodeURIComponent(userId)}`, {
            method: "DELETE",
          });
          if (!res.ok) {
            status.textContent = "Failed to remove member.";
            status.className = "error";
            return;
          }
          await loadMembers();
        } catch {
          status.textContent = "Failed to remove member.";
          status.className = "error";
        }
      });
    }

    async function createHousehold() {
      const name = prompt("New household name:");
      if (!name || !name.trim()) return;
      try {
        const res = await fetch("/api/households", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: name.trim() }),
        });
        if (!res.ok) {
          status.textContent = "Failed to create household.";
          status.className = "error";
          return;
        }
        const data = await res.json();
        const householdsRes = await fetch("/api/households");
        const hd = await householdsRes.json().catch(() => ({}));
        HOUSEHOLDS = hd.households || [];
        HID = data.household.id;
        saveHousehold(HID);
        populateHouseholds();
        await loadMembers();
        load();
      } catch {
        status.textContent = "Failed to create household.";
        status.className = "error";
      }
    }

    async function initAuth() {
      const res = await fetch("/auth/freebuff/session");
      const data = await res.json().catch(() => ({}));
      if (data && data.user) {
        authStatus.textContent = `Signed in as ${data.user.name || data.user.email || data.user.sub}`;
        signoutForm.hidden = false;
        signin.hidden = true;
        const [me, householdData] = await Promise.all([
          fetch("/api/me").then((r) => r.json()),
          fetch("/api/households").then((r) => r.json()).catch(() => ({})),
        ]);
        MYSUB = me.user.sub;
        HOUSEHOLDS = householdData.households || [];
        const saved = savedHousehold();
        HID = (saved && HOUSEHOLDS.some((h) => h.id === saved) ? saved : HOUSEHOLDS[0]?.id) || null;
        if (!HID) {
          authStatus.textContent = "No household available.";
          return;
        }
        populateHouseholds();
        await loadMembers();
        expenseDate.value = todayInput();
        settleDate.value = todayInput();
        budgetSection.hidden = false;
        loadBudget();
        inventorySection.hidden = false;
        loadInventory();
        calendarSection.hidden = false;
        loadCalendar();
        notificationsSection.hidden = false;
        loadNotifications();
        if (new URLSearchParams(location.search).get("invite")) {
          await acceptInviteFromUrl();
        }
        addForm.hidden = false;
        filters.hidden = false;
        load();
      } else {
        authStatus.textContent = "Signed out.";
        const inviteToken = new URLSearchParams(location.search).get("invite");
        if (inviteToken) {
          signin.href = `/auth/freebuff/signin?returnTo=${encodeURIComponent("/?invite=" + inviteToken)}`;
        }
        signin.hidden = false;
        signoutForm.hidden = true;
        addForm.hidden = true;
        filters.hidden = true;
        householdRow.hidden = true;
        settingsSection.hidden = true;
        householdSelect.replaceChildren();
        HOUSEHOLDS = [];
        MEMBERS = [];
        CATEGORIES = [];
        budgetSection.hidden = true;
        inventorySection.hidden = true;
        calendarSection.hidden = true;
        notificationsSection.hidden = true;
        emptyItem(list, "Sign in to view tasks.");
      }
    }

    function queryString() {
      const params = new URLSearchParams();
      if (filterAssignee.value) params.set("assignee", filterAssignee.value);
      if (filterStatus.value) params.set("status", filterStatus.value);
      if (filterPriority.value) params.set("priority", filterPriority.value);
      if (filterDue.value) params.set("due", filterDue.value);
      const qs = params.toString();
      return qs ? `?${qs}` : "";
    }

    async function load() {
      status.textContent = "Loading…";
      status.className = "muted";
      try {
        const res = await fetch(`/api/households/${HID}/tasks${queryString()}`);
        const data = await res.json();
        render(data.tasks || []);
        status.textContent = "";
        status.className = "muted";
      } catch (e) {
        status.textContent = "Failed to load tasks.";
        status.className = "error";
      }
    }

    // Server date values: date-only means a calendar day, a value without an
    // offset is a wall-clock time (household-local), and Z/offset values are
    // absolute instants. Parsing date-only values with `new Date(value)` would
    // read them as UTC midnight and show the previous day west of UTC.
    function parseServerDate(value) {
      const raw = String(value || "").trim();
      if (!raw) return null;
      const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(raw);
      if (dateOnly) {
        const [y, m, d] = raw.split("-").map(Number);
        return new Date(y, m - 1, d);
      }
      if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?$/.test(raw)) {
        const [datePart, timePart] = raw.replace(" ", "T").split("T");
        const [y, m, d] = datePart.split("-").map(Number);
        const [hh, mm, ss] = timePart.split(":").map(Number);
        return new Date(y, m - 1, d, hh, mm, ss || 0);
      }
      const date = new Date(raw);
      return Number.isNaN(date.getTime()) ? null : date;
    }

    function formatServerDate(value) {
      const date = parseServerDate(value);
      if (!date) return "";
      if (/^\d{4}-\d{2}-\d{2}$/.test(String(value).trim())) {
        return date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
      }
      return date.toLocaleString();
    }

    function toLocalInput(value) {
      const date = parseServerDate(value);
      if (!date) return "";
      const pad = (n) => String(n).padStart(2, "0");
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
    }

    function todayInput() {
      const now = new Date();
      const pad = (n) => String(n).padStart(2, "0");
      return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    }

    function priorityName(value) {
      return value.charAt(0).toUpperCase() + value.slice(1);
    }

    function editFormFor(task, li, editBtn) {
      const form = document.createElement("form");
      form.className = "editForm";

      const assignee = document.createElement("select");
      assignee.name = "assignee";
      assignee.setAttribute("aria-label", "Assignee");
      addMemberOption(assignee, "Unassigned", "");
      for (const m of MEMBERS) addMemberOption(assignee, labelFor(m.user_id), m.user_id);
      assignee.value = task.assignee_id || "";

      const due = document.createElement("input");
      due.type = "datetime-local";
      due.name = "due";
      due.setAttribute("aria-label", "Due date");
      due.value = toLocalInput(task.due_at);

      const priority = document.createElement("select");
      priority.name = "priority";
      priority.setAttribute("aria-label", "Priority");
      for (const value of ["low", "medium", "high"]) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = priorityName(value);
        priority.append(option);
      }
      priority.value = task.priority || "medium";

      const recurrence = document.createElement("select");
      recurrence.name = "recurrence";
      recurrence.setAttribute("aria-label", "Repeat");
      for (const value of ["none", "daily", "weekly", "monthly"]) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = value === "none" ? "Does not repeat" : value.charAt(0).toUpperCase() + value.slice(1);
        recurrence.append(option);
      }
      recurrence.value = task.recurrence || "none";

      const save = document.createElement("button");
      save.type = "submit";
      save.textContent = "Save";

      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.textContent = "Cancel";
      cancel.addEventListener("click", () => {
        form.remove();
        li.classList.remove("editing");
        editBtn.hidden = false;
      });

      form.append(assignee, due, priority, recurrence, save, cancel);
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        save.disabled = true;
        status.textContent = "";
        status.className = "muted";
        try {
          const res = await fetch(`/api/households/${HID}/tasks/${task.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              assignee_id: assignee.value || null,
              due_at: due.value || null,
              priority: priority.value,
              recurrence: recurrence.value,
            }),
          });
          if (!res.ok) {
            status.textContent = "Failed to update task.";
            status.className = "error";
            return;
          }
          load();
        } catch {
          status.textContent = "Failed to update task.";
          status.className = "error";
        } finally {
          save.disabled = false;
        }
      });
      return form;
    }

    function emptyItem(list, text) {
      const li = document.createElement("li");
      li.className = "muted";
      li.textContent = text;
      list.append(li);
    }

    function setFieldError(input, message) {
      input.setAttribute("aria-invalid", "true");
      let err = input.parentElement && input.parentElement.querySelector(`.field-error[data-for="${input.id}"]`);
      if (!err) {
        err = document.createElement("span");
        err.className = "field-error";
        err.id = `${input.id}-error`;
        err.dataset.for = input.id;
        err.setAttribute("role", "alert");
        err.setAttribute("aria-live", "assertive");
        if (input.parentElement) input.parentElement.insertBefore(err, input.nextSibling);
      }
      err.textContent = message;
      input.setAttribute("aria-describedby", err.id);
    }
    function clearFieldError(input) {
      input.removeAttribute("aria-invalid");
      const err = input.parentElement && input.parentElement.querySelector(`.field-error[data-for="${input.id}"]`);
      if (err) err.textContent = "";
      if (input.getAttribute("aria-describedby") === `${input.id}-error`) input.removeAttribute("aria-describedby");
    }
    function isRequiredValid(input) {
      if (input.hasAttribute("required") && !String(input.value || "").trim()) return false;
      if (input.type === "number" && input.min !== "" && input.value !== "" && Number(input.value) < Number(input.min)) return false;
      return true;
    }
    async function withLoading(btn, loadingLabel, fn) {
      if (!btn) return fn();
      const prevText = btn.textContent;
      btn.disabled = true;
      btn.textContent = loadingLabel;
      try { await fn(); }
      finally { btn.disabled = false; btn.textContent = prevText; }
    }

    function render(tasks) {
      list.replaceChildren();
      if (!tasks.length) {
        emptyItem(list, "No tasks match.");
        return;
      }
      for (const t of tasks) {
        const li = document.createElement("li");
        li.className = t.status === "done" ? "done" : "";
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = t.status === "done";
        cb.setAttribute("aria-label", `Mark ${t.title} as done`);
        cb.addEventListener("change", () => toggle(t.id, cb.checked));
        const title = document.createElement("span");
        title.className = "title";
        title.textContent = t.title;
        const meta = document.createElement("span");
        meta.className = "meta";
        if (t.assignee_id) {
          const a = document.createElement("span");
          a.textContent = labelFor(t.assignee_id);
          meta.append(a);
        }
        if (t.due_at) {
          const d = document.createElement("span");
          d.textContent = formatServerDate(t.due_at);
          if (t.overdue) d.className = "overdue";
          meta.append(d);
        }
        const p = document.createElement("span");
        p.className = `prio ${t.priority}`;
        p.textContent = t.priority;
        meta.append(p);
        const editBtn = document.createElement("button");
        editBtn.type = "button";
        editBtn.className = "editBtn";
        editBtn.textContent = "Edit";
        editBtn.setAttribute("aria-label", `Edit ${t.title}`);
        editBtn.addEventListener("click", () => {
          if (li.classList.contains("editing")) return;
          li.classList.add("editing");
          editBtn.hidden = true;
          li.append(editFormFor(t, li, editBtn));
        });
        li.append(cb, title, meta, editBtn);
        list.append(li);
      }
    }

    function currentCurrency() {
      const h = HOUSEHOLDS.find((x) => x.id === HID);
      return (h && h.currency) || "USD";
    }

    function money(cents) {
      return (cents / 100).toLocaleString(undefined, { style: "currency", currency: currentCurrency() });
    }

    function categoryName(id) {
      const c = CATEGORIES.find((x) => x.id === id);
      return c ? c.name : "Uncategorized";
    }

    function renderCategoryOptions() {
      const currentExpense = expenseCategory.value;
      const currentLimit = limitCategory.value;
      for (const select of [expenseCategory, limitCategory]) {
        select.replaceChildren();
        for (const c of CATEGORIES) {
          const option = document.createElement("option");
          option.value = String(c.id);
          option.textContent = c.name;
          select.append(option);
        }
      }
      if (currentExpense) expenseCategory.value = currentExpense;
      if (currentLimit) limitCategory.value = currentLimit;
    }

    function expenseEditForm(expense, li, editBtn) {
      const form = document.createElement("form");
      form.className = "editForm";

      const amount = document.createElement("input");
      amount.type = "number";
      amount.min = "0.01";
      amount.step = "0.01";
      amount.required = true;
      amount.value = (expense.amount_cents / 100).toFixed(2);
      amount.setAttribute("aria-label", "Amount");

      const category = document.createElement("select");
      category.setAttribute("aria-label", "Category");
      for (const c of CATEGORIES) {
        const option = document.createElement("option");
        option.value = String(c.id);
        option.textContent = c.name;
        category.append(option);
      }
      category.value = String(expense.category_id);

      const date = document.createElement("input");
      date.type = "date";
      date.required = true;
      date.value = expense.date;
      date.setAttribute("aria-label", "Date");

      const recurrence = document.createElement("select");
      recurrence.setAttribute("aria-label", "Repeat");
      for (const value of ["none", "daily", "weekly", "monthly"]) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = value === "none" ? "Does not repeat" : value.charAt(0).toUpperCase() + value.slice(1);
        recurrence.append(option);
      }
      recurrence.value = expense.recurrence || "none";

      const remind = document.createElement("input");
      remind.type = "datetime-local";
      remind.setAttribute("aria-label", "Remind at");
      remind.value = expense.remind_at ? expense.remind_at.slice(0, 16).replace(" ", "T") : "";

      const save = document.createElement("button");
      save.type = "submit";
      save.textContent = "Save";

      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.textContent = "Cancel";
      cancel.addEventListener("click", () => {
        form.remove();
        li.classList.remove("editing");
        editBtn.hidden = false;
      });

      form.append(amount, category, date, recurrence, remind, save, cancel);
      form.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        save.disabled = true;
        budgetStatus.textContent = "";
        budgetStatus.className = "muted";
        try {
          const res = await fetch(`/api/households/${HID}/expenses/${expense.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              amount_cents: Math.round(Number(amount.value) * 100),
              category_id: Number(category.value),
              date: date.value,
              recurrence: recurrence.value,
              remind_at: remind.value || null,
            }),
          });
          if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            budgetStatus.textContent = data?.error?.message || "Failed to update expense.";
            budgetStatus.className = "error";
            return;
          }
          loadBudget();
        } catch {
          budgetStatus.textContent = "Failed to update expense.";
          budgetStatus.className = "error";
        } finally {
          save.disabled = false;
        }
      });
      return form;
    }

    function renderExpenses() {
      const expenses = EXPENSES.filter((e) => e.date.slice(0, 7) === BUDGET_MONTH);
      expenseList.replaceChildren();
      if (!expenses.length) {
        emptyItem(expenseList, `No expenses in ${BUDGET_MONTH}.`);
        return;
      }
      for (const e of expenses) {
        const li = document.createElement("li");
        const amount = document.createElement("span");
        amount.className = "title";
        amount.textContent = `${money(e.amount_cents)} · ${categoryName(e.category_id)}`;
        const meta = document.createElement("span");
        meta.className = "meta";
        meta.textContent = `${labelFor(e.payer_id)} · ${e.date}` + (e.recurrence ? ` · repeats ${e.recurrence}` : "");
        const edit = document.createElement("button");
        edit.type = "button";
        edit.className = "editBtn";
        edit.textContent = "Edit";
        edit.setAttribute("aria-label", `Edit expense ${e.id}`);
        edit.addEventListener("click", () => {
          edit.hidden = true;
          li.classList.add("editing");
          li.append(expenseEditForm(e, li, edit));
        });
        const del = document.createElement("button");
        del.type = "button";
        del.className = "editBtn";
        del.textContent = "Delete";
        del.setAttribute("aria-label", `Delete expense ${e.id}`);
        del.addEventListener("click", () => deleteExpense(e.id, del));
        if (e.recurrence && e.recurrence !== "none") {
          const adv = document.createElement("button");
          adv.type = "button";
          adv.className = "editBtn";
          adv.textContent = "Next";
          adv.setAttribute("aria-label", `Advance expense ${e.id}`);
          adv.addEventListener("click", async () => {
            await withLoading(adv, "Advancing…", async () => {
              const res = await fetch(`/api/households/${HID}/expenses/${e.id}/advance`, { method: "POST", headers: { Origin: window.location.origin } });
              if (!res.ok) { budgetStatus.textContent = "Failed to advance expense."; budgetStatus.className = "error"; return; }
              loadBudget();
            });
          });
          li.append(adv);
        }
        const receiptStatus = document.createElement("span");
        receiptStatus.className = "muted";
        for (const r of e.receipts || []) {
          const link = document.createElement("a");
          link.href = `/api/households/${HID}/receipts/${r.id}`;
          link.target = "_blank";
          link.rel = "noopener";
          link.textContent = r.filename || "Download receipt";
          link.setAttribute("aria-label", `Download receipt ${r.filename || r.id}`);
          const delReceipt = document.createElement("button");
          delReceipt.type = "button";
          delReceipt.className = "editBtn";
          delReceipt.textContent = "Delete receipt";
          delReceipt.setAttribute("aria-label", `Delete receipt ${r.id || ""}`);
          delReceipt.addEventListener("click", async () => {
            await withLoading(delReceipt, "Removing…", async () => {
              const res = await fetch(`/api/households/${HID}/receipts/${r.id}`, { method: "DELETE" });
              if (!res.ok) {
                receiptStatus.textContent = "Failed to delete receipt.";
                receiptStatus.className = "error";
                return;
              }
              loadBudget();
            });
          });
          li.append(link, delReceipt);
        }
        const receiptInput = document.createElement("input");
        receiptInput.type = "file";
        receiptInput.accept = "image/*,application/pdf";
        receiptInput.setAttribute("aria-label", `Upload receipt for expense ${e.id}`);
        receiptInput.addEventListener("change", async () => {
          const file = receiptInput.files && receiptInput.files[0];
          if (!file) return;
          receiptStatus.textContent = "Uploading…";
          receiptStatus.className = "muted";
          const fd = new FormData();
          fd.append("file", file);
          try {
            const res = await fetch(`/api/households/${HID}/expenses/${e.id}/receipt`, { method: "POST", body: fd });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
              receiptStatus.textContent = data?.error?.message || "Receipt upload failed.";
              receiptStatus.className = "error";
              return;
            }
            receiptInput.value = "";
            loadBudget();
          } catch {
            receiptStatus.textContent = "Receipt upload failed.";
            receiptStatus.className = "error";
          }
        });
        li.append(amount, meta, edit, del, receiptInput, receiptStatus);
        expenseList.append(li);
      }
    }

    function renderBillReminders(reminders) {
      billReminderList.replaceChildren();
      if (!reminders.length) {
        emptyItem(billReminderList, "No due bill reminders.");
        return;
      }
      for (const r of reminders) {
        const li = document.createElement("li");
        const name = document.createElement("span");
        name.className = "title";
        name.textContent = `${money(r.amount_cents)} bill due ${r.date}` + (r.recurrence ? ` · repeats ${r.recurrence}` : "");
        const ack = document.createElement("button");
        ack.type = "button";
        ack.className = "editBtn";
        ack.textContent = "Acknowledge";
        ack.setAttribute("aria-label", `Acknowledge bill reminder ${r.id}`);
        ack.addEventListener("click", async () => {
          await fetch(`/api/households/${HID}/expenses/${r.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json", Origin: window.location.origin },
            body: JSON.stringify({ reminded: true }),
          });
          loadBudget();
        });
        li.append(name, ack);
        billReminderList.append(li);
      }
    }

    function renderSummary(summary) {
      if (!summary || !summary.month) return;
      const parts = (summary.by_category || []).map((r) => `${r.category || "Uncategorized"} ${money(r.total_cents)}`);
      budgetSummary.textContent = `${summary.month}: ${money(summary.total_cents || 0)} total` + (parts.length ? ` — ${parts.join(" · ")}` : "");
    }

    function renderBalances(balances) {
      balanceList.replaceChildren();
      if (!balances.length) {
        emptyItem(balanceList, "No balances.");
        return;
      }
      for (const b of balances) {
        const li = document.createElement("li");
        const name = document.createElement("span");
        name.className = "title";
        name.textContent = labelFor(b.user_id);
        const net = document.createElement("span");
        net.className = "meta";
        net.textContent = b.net_cents >= 0 ? `is owed ${money(b.net_cents)}` : `owes ${money(-b.net_cents)}`;
        li.append(name, net);
        balanceList.append(li);
      }
    }

    function renderLimits(month, limits, alerts) {
      limitList.replaceChildren();
      if (!limits.length) {
        emptyItem(limitList, `No limits for ${month}.`);
      }
      for (const l of limits) {
        const li = document.createElement("li");
        const name = document.createElement("span");
        name.className = "title";
        name.textContent = `${l.category} — ${money(l.spent_cents)} of ${money(l.limit_cents)}`;
        const meta = document.createElement("span");
        meta.className = "meta";
        meta.textContent = l.over ? `over by ${money(-l.remaining_cents)}` : `${money(l.remaining_cents)} left`;
        li.append(name, meta);
        if (isOwner()) {
          const del = document.createElement("button");
          del.type = "button";
          del.className = "editBtn";
          del.textContent = "Remove";
          del.setAttribute("aria-label", `Remove ${l.category} limit`);
          del.addEventListener("click", () => deleteLimit(l.id, del));
          li.append(del);
        }
        limitList.append(li);
      }
      budgetAlerts.hidden = !alerts.length;
      budgetAlerts.textContent = alerts.length
        ? `Over budget (${month}): ${alerts.map((a) => `${a.category} ${money(a.spent_cents)} of ${money(a.limit_cents)}`).join(" · ")}`
        : "";
    }

    // The single refresh path: one month drives the summary, expenses, limits and balances (FR-024–FR-026).
    async function loadBudget() {
      if (!HID) return;
      budgetMonth.value = BUDGET_MONTH;
      if (expenseDate.value.slice(0, 7) !== BUDGET_MONTH) expenseDate.value = `${BUDGET_MONTH}-01`;
      budgetStatus.textContent = "";
      budgetStatus.className = "muted";
      try {
        const [cats, expenses, summary, limits, balances, settlements, billReminders] = await Promise.all([
          fetch(`/api/households/${HID}/categories`).then((r) => r.json()).catch(() => ({})),
          fetch(`/api/households/${HID}/expenses`).then((r) => r.json()).catch(() => ({})),
          fetch(`/api/households/${HID}/expenses/summary?month=${BUDGET_MONTH}`).then((r) => r.json()).catch(() => ({})),
          fetch(`/api/households/${HID}/budgets?month=${BUDGET_MONTH}`).then((r) => r.json()).catch(() => ({})),
          fetch(`/api/households/${HID}/balances`).then((r) => r.json()).catch(() => ({})),
          fetch(`/api/households/${HID}/settlements`).then((r) => r.json()).catch(() => ({})),
          fetch(`/api/households/${HID}/expenses?reminders=true`).then((r) => r.json()).catch(() => ({})),
        ]);
        CATEGORIES = cats.categories || [];
        EXPENSES = expenses.expenses || [];
        renderCategoryOptions();
        renderExpenses();
        renderSummary(summary);
        renderLimits(BUDGET_MONTH, limits.budgets || [], limits.alerts || []);
        renderBalances(balances.balances || []);
        renderSettlements(settlements.settlements || []);
        renderBillReminders(billReminders.reminders || []);
        budgetSection.hidden = false;
        limitForm.hidden = !isOwner();
      } catch {
        budgetStatus.textContent = "Failed to load budget.";
        budgetStatus.className = "error";
      }
    }

    async function loadInventory() {
      if (!HID) return;
      inventoryStatus.textContent = "";
      inventoryStatus.className = "muted";
      try {
        const [inv, shop] = await Promise.all([
          fetch(`/api/households/${HID}/inventory`).then((r) => r.json()).catch(() => ({})),
          fetch(`/api/households/${HID}/shopping-list`).then((r) => r.json()).catch(() => ({})),
        ]);
        renderInventory(inv.items || []);
        renderShopping(shop.items || []);
        inventorySection.hidden = false;
      } catch {
        inventoryStatus.textContent = "Failed to load inventory.";
        inventoryStatus.className = "error";
      }
    }

    async function loadCalendar() {
      if (!HID) return;
      calendarStatus.textContent = "";
      calendarStatus.className = "muted";
      try {
        const [evRes, remRes] = await Promise.all([
          fetch(`/api/households/${HID}/calendar`).then((r) => r.json()).catch(() => ({})),
          fetch(`/api/households/${HID}/calendar?reminders=true`).then((r) => r.json()).catch(() => ({})),
        ]);
        renderCalendar(evRes.events || []);
        renderReminders(remRes.reminders || []);
        calendarSection.hidden = false;
      } catch {
        calendarStatus.textContent = "Failed to load calendar.";
        calendarStatus.className = "error";
      }
    }

    async function loadNotifications() {
      if (!MYSUB) return;
      notificationStatus.textContent = "";
      notificationStatus.className = "muted";
      try {
        const [listRes, countRes] = await Promise.all([
          fetch("/api/notifications").then((r) => r.json()).catch(() => ({})),
          fetch("/api/notifications/unread-count").then((r) => r.json()).catch(() => ({})),
        ]);
        renderNotifications(listRes.notifications || []);
        notifUnread.textContent = String(countRes.count ?? 0);
      } catch {
        notificationStatus.textContent = "Failed to load notifications.";
        notificationStatus.className = "error";
      }
    }

    const NOTIFICATION_KINDS = {
      "task.assigned": "Task",
      "expense.split": "Expense",
      "bill.reminder": "Bill",
      "inventory.low_stock": "Inventory",
      "reminder.due": "Reminder",
    };

    function notificationPayload(n) {
      try {
        const payload = JSON.parse(n.payload_json || "{}");
        return payload && typeof payload === "object" ? payload : {};
      } catch {
        return {};
      }
    }

    // FR-070 rows show what happened, not the internal type or JSON payload.
    function notificationText(n) {
      const payload = notificationPayload(n);
      switch (n.type) {
        case "task.assigned":
          return payload.title ? `Task assigned: ${payload.title}` : "A task was assigned to you.";
        case "expense.split":
          return typeof payload.amount_cents === "number"
            ? `You were added to an expense of ${money(payload.amount_cents)}.`
            : "You were added to an expense.";
        case "bill.reminder":
          return "A recurring bill is due.";
        case "inventory.low_stock":
          return payload.name ? `${payload.name} is running low.` : "An inventory item is running low.";
        case "reminder.due":
          return payload.title ? `Reminder: ${payload.title}` : "A reminder is due.";
        default:
          return "You have a new notification.";
      }
    }

    function renderNotifications(items) {
      notificationList.replaceChildren();
      if (!items.length) {
        emptyItem(notificationList, "No notifications.");
        return;
      }
      for (const n of items) {
        const li = document.createElement("li");
        if (n.read) li.className = "done";
        const text = notificationText(n);
        const title = document.createElement("span");
        title.className = "title";
        title.textContent = text;
        const meta = document.createElement("span");
        meta.className = "meta";
        meta.textContent = NOTIFICATION_KINDS[n.type] || "Notice";
        li.append(title, meta);
        if (n.read) {
          const read = document.createElement("span");
          read.className = "muted";
          read.textContent = "Read";
          li.append(read);
        } else {
          const ack = document.createElement("button");
          ack.type = "button";
          ack.className = "editBtn";
          ack.textContent = "Mark read";
          ack.setAttribute("aria-label", `Mark read: ${text}`);
          ack.addEventListener("click", async () => {
            await fetch(`/api/notifications/${n.id}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json", Origin: window.location.origin },
              body: JSON.stringify({ read: true }),
            });
            loadNotifications();
          });
          li.append(ack);
        }
        notificationList.append(li);
      }
    }

    function renderCalendar(events) {
      calendarList.replaceChildren();
      if (!events.length) {
        emptyItem(calendarList, "No events.");
        return;
      }
      for (const ev of events) {
        const li = document.createElement("li");
        const name = document.createElement("span");
        name.className = "title";
        name.textContent = ev.title + (ev.recurrence ? ` (${ev.recurrence})` : "");
        const meta = document.createElement("span");
        meta.className = "meta";
        meta.textContent = `${formatServerDate(ev.start_at)}${ev.end_at ? ` – ${formatServerDate(ev.end_at)}` : ""}` + (ev.all_day ? " · all day" : "");
        const del = document.createElement("button");
        del.type = "button";
        del.className = "editBtn";
        del.textContent = "Delete";
        del.setAttribute("aria-label", `Delete ${ev.title}`);
        del.addEventListener("click", async () => {
          if (!confirm(`Delete ${ev.title}?`)) return;
          await withLoading(del, "Removing…", async () => {
            const res = await fetch(`/api/households/${HID}/calendar/${ev.id}`, { method: "DELETE" });
            if (!res.ok) { calendarStatus.textContent = "Failed to delete event."; calendarStatus.className = "error"; return; }
            loadCalendar();
          });
        });
        if (ev.recurrence) {
          const adv = document.createElement("button");
          adv.type = "button";
          adv.className = "editBtn";
          adv.textContent = "Next";
          adv.setAttribute("aria-label", `Advance ${ev.title}`);
          adv.addEventListener("click", async () => {
            await withLoading(adv, "Advancing…", async () => {
              const res = await fetch(`/api/households/${HID}/calendar/${ev.id}/advance`, { method: "POST", headers: { Origin: window.location.origin } });
              if (!res.ok) { calendarStatus.textContent = "Failed to advance event."; calendarStatus.className = "error"; return; }
              loadCalendar();
            });
          });
          li.append(name, meta, adv, del);
        } else {
          li.append(name, meta, del);
        }
        calendarList.append(li);
      }
    }

    function renderReminders(reminders) {
      reminderList.replaceChildren();
      if (!reminders.length) {
        emptyItem(reminderList, "No due reminders.");
        return;
      }
      for (const r of reminders) {
        const li = document.createElement("li");
        const name = document.createElement("span");
        name.className = "title";
        name.textContent = r.title;
        const ack = document.createElement("button");
        ack.type = "button";
        ack.className = "editBtn";
        ack.textContent = "Acknowledge";
        ack.setAttribute("aria-label", `Acknowledge reminder ${r.title}`);
        ack.addEventListener("click", async () => {
          await fetch(`/api/households/${HID}/calendar/${r.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ reminded: true }),
          });
          loadCalendar();
        });
        li.append(name, ack);
        reminderList.append(li);
      }
    }

    function renderInventory(items) {
      inventoryList.replaceChildren();
      if (!items.length) {
        emptyItem(inventoryList, "No inventory items.");
        return;
      }
      for (const it of items) {
        const li = document.createElement("li");
        const name = document.createElement("span");
        name.className = "title";
        name.textContent = `${it.name} — ${it.quantity} ${it.unit}` + (it.location ? ` (${it.location})` : "");
        const meta = document.createElement("span");
        meta.className = "meta";
        const flags = [];
        if (it.low_stock) flags.push("low stock");
        if (it.expiring) flags.push("expiring soon");
        meta.textContent = [it.expiry ? `expires ${it.expiry}` : "", flags.join(", ")].filter(Boolean).join(" · ");
        const del = document.createElement("button");
        del.type = "button";
        del.className = "editBtn";
        del.textContent = "Delete";
        del.setAttribute("aria-label", `Delete ${it.name}`);
        del.addEventListener("click", async () => {
          if (!confirm(`Delete ${it.name}?`)) return;
          const res = await fetch(`/api/households/${HID}/inventory/${it.id}`, { method: "DELETE" });
          if (!res.ok) { inventoryStatus.textContent = "Failed to delete item."; inventoryStatus.className = "error"; return; }
          loadInventory();
        });
        li.append(name, meta, del);
        inventoryList.append(li);
      }
    }

    function renderShopping(items) {
      shoppingList.replaceChildren();
      if (!items.length) {
        emptyItem(shoppingList, "Shopping list empty.");
        return;
      }
      for (const it of items) {
        const li = document.createElement("li");
        if (it.checked) li.className = "done";
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = !!it.checked;
        cb.setAttribute("aria-label", `Mark ${it.name} as purchased`);
        cb.addEventListener("change", async () => {
          await fetch(`/api/households/${HID}/shopping-list/${it.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ checked: cb.checked }),
          });
          loadInventory();
        });
        const name = document.createElement("span");
        name.className = "title";
        name.textContent = it.name + (it.quantity != null ? ` — ${it.quantity} ${it.unit || ""}` : "");
        li.append(cb, name);
        shoppingList.append(li);
      }
    }

    invName.addEventListener("input", () => clearFieldError(invName));
    invQty.addEventListener("input", () => clearFieldError(invQty));
    invUnit.addEventListener("input", () => clearFieldError(invUnit));
    invName.addEventListener("blur", () => { if (!invName.value.trim()) setFieldError(invName, "Name is required."); });
    invQty.addEventListener("blur", () => { if (!invQty.value) setFieldError(invQty, "Quantity is required."); });
    invUnit.addEventListener("blur", () => { if (!invUnit.value.trim()) setFieldError(invUnit, "Unit is required."); });
    inventoryForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = invName.value.trim();
      if (!name) { setFieldError(invName, "Name is required."); invName.focus(); return; }
      if (!invQty.value) { setFieldError(invQty, "Quantity is required."); invQty.focus(); return; }
      if (!invUnit.value.trim()) { setFieldError(invUnit, "Unit is required."); invUnit.focus(); return; }
      clearFieldError(invName); clearFieldError(invQty); clearFieldError(invUnit);
      const body = { name, quantity: Number(invQty.value), unit: invUnit.value.trim() };
      if (invLocation.value.trim()) body.location = invLocation.value.trim();
      if (invExpiry.value) body.expiry = invExpiry.value;
      if (invThreshold.value !== "") body.low_stock_threshold = Number(invThreshold.value);
      inventoryStatus.textContent = "";
      inventoryStatus.className = "muted";
      const btn = inventoryForm.querySelector('button[type="submit"]');
      await withLoading(btn, "Saving…", async () => {
        try {
          const res = await fetch(`/api/households/${HID}/inventory`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          });
          if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            inventoryStatus.textContent = data?.error?.message || "Failed to add item.";
            inventoryStatus.className = "error";
            return;
          }
          invName.value = "";
          invQty.value = "";
          invUnit.value = "";
          invLocation.value = "";
          invExpiry.value = "";
          invThreshold.value = "";
          clearFieldError(invName); clearFieldError(invQty); clearFieldError(invUnit);
          loadInventory();
        } catch {
          inventoryStatus.textContent = "Failed to add item.";
          inventoryStatus.className = "error";
        }
      });
    });

    calTitle.addEventListener("input", () => clearFieldError(calTitle));
    calStart.addEventListener("input", () => clearFieldError(calStart));
    calTitle.addEventListener("blur", () => { if (!calTitle.value.trim()) setFieldError(calTitle, "Title is required."); });
    calStart.addEventListener("blur", () => { if (!calStart.value) setFieldError(calStart, "Start date is required."); });
    calendarForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const title = calTitle.value.trim();
      if (!title) { setFieldError(calTitle, "Title is required."); calTitle.focus(); return; }
      if (!calStart.value) { setFieldError(calStart, "Start date is required."); calStart.focus(); return; }
      clearFieldError(calTitle); clearFieldError(calStart);
      const body = { title, start_at: calStart.value };
      if (calEnd.value) body.end_at = calEnd.value;
      if (calAllDay.checked) body.all_day = true;
      if (calRecurrence.value && calRecurrence.value !== "none") body.recurrence = calRecurrence.value;
      if (calRemind.value) body.remind_at = calRemind.value;
      calendarStatus.textContent = "";
      calendarStatus.className = "muted";
      const btn = calendarForm.querySelector('button[type="submit"]');
      await withLoading(btn, "Saving…", async () => {
        try {
          const res = await fetch(`/api/households/${HID}/calendar`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          });
          if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            calendarStatus.textContent = data?.error?.message || "Failed to add event.";
            calendarStatus.className = "error";
            return;
          }
          calTitle.value = "";
          calStart.value = "";
          calEnd.value = "";
          calAllDay.checked = false;
          calRecurrence.value = "none";
          calRemind.value = "";
          clearFieldError(calTitle); clearFieldError(calStart);
          loadCalendar();
        } catch {
          calendarStatus.textContent = "Failed to add event.";
          calendarStatus.className = "error";
        }
      });
    });

    // In-app notifications have no push channel in V2, so the badge refreshes when
    // the page regains focus and once a minute while it is visible (FR-070).
    window.addEventListener("focus", () => {
      if (HID) loadNotifications();
    });
    setInterval(() => {
      if (HID && document.visibilityState === "visible") loadNotifications();
    }, 60000);

    notifReadAllBtn.addEventListener("click", async () => {
      notificationStatus.textContent = "";
      notificationStatus.className = "muted";
      await withLoading(notifReadAllBtn, "Marking…", async () => {
        try {
          await fetch("/api/notifications/read-all", { method: "POST", headers: { Origin: window.location.origin } });
          loadNotifications();
        } catch {
          notificationStatus.textContent = "Failed to mark all read.";
          notificationStatus.className = "error";
        }
      });
    });

    seedLowStockBtn.addEventListener("click", async () => {
      inventoryStatus.textContent = "";
      inventoryStatus.className = "muted";
      await withLoading(seedLowStockBtn, "Adding…", async () => {
        try {
          const res = await fetch(`/api/households/${HID}/shopping-list`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ from_low_stock: true }),
          });
          if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            inventoryStatus.textContent = data?.error?.message || "Failed to seed list.";
            inventoryStatus.className = "error";
            return;
          }
          loadInventory();
        } catch {
          inventoryStatus.textContent = "Failed to seed list.";
          inventoryStatus.className = "error";
        }
      });
    });

    function shiftMonth(delta) {
      const [year, month] = BUDGET_MONTH.split("-").map(Number);
      BUDGET_MONTH = new Date(Date.UTC(year, month - 1 + delta, 1)).toISOString().slice(0, 7);
      loadBudget();
    }

    async function deleteLimit(id, btn) {
      if (!confirm("Remove this budget limit?")) return;
      await withLoading(btn, "Removing…", async () => {
        const res = await fetch(`/api/households/${HID}/budgets/${id}`, { method: "DELETE" });
        if (!res.ok) {
          budgetStatus.textContent = "Failed to remove limit.";
          budgetStatus.className = "error";
          return;
        }
        loadBudget();
      });
    }

    function renderSettlements(settlements) {
      settlementList.replaceChildren();
      if (!settlements.length) {
        emptyItem(settlementList, "No payments recorded.");
        return;
      }
      for (const s of settlements) {
        const li = document.createElement("li");
        const title = document.createElement("span");
        title.className = "title";
        title.textContent = `${labelFor(s.from_user_id)} paid ${labelFor(s.to_user_id)} ${money(s.amount_cents)}`;
        const meta = document.createElement("span");
        meta.className = "meta";
        meta.textContent = s.date;
        li.append(title, meta);
        if (isOwner() || s.created_by === MYSUB) {
          const del = document.createElement("button");
          del.type = "button";
          del.className = "editBtn";
          del.textContent = "Remove";
          del.setAttribute("aria-label", `Remove payment ${s.id}`);
          del.addEventListener("click", () => deleteSettlement(s.id, del));
          li.append(del);
        }
        settlementList.append(li);
      }
    }

    async function deleteSettlement(id, btn) {
      if (!confirm("Remove this payment?")) return;
      await withLoading(btn, "Removing…", async () => {
        const res = await fetch(`/api/households/${HID}/settlements/${id}`, { method: "DELETE" });
        if (!res.ok) {
          budgetStatus.textContent = "Failed to remove payment.";
          budgetStatus.className = "error";
          return;
        }
        loadBudget();
      });
    }

    settleAmount.addEventListener("input", () => clearFieldError(settleAmount));
    settleAmount.addEventListener("blur", () => { if (!settleAmount.value || Number(settleAmount.value) <= 0) setFieldError(settleAmount, "Enter a positive amount."); });
    settleDate.addEventListener("input", () => clearFieldError(settleDate));
    settleDate.addEventListener("blur", () => { if (!settleDate.value) setFieldError(settleDate, "Payment date is required."); });
    settleForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const amount_cents = Math.round(Number(settleAmount.value) * 100);
      if (!amount_cents || amount_cents <= 0) { setFieldError(settleAmount, "Enter a positive amount."); settleAmount.focus(); return; }
      if (!settleDate.value) { setFieldError(settleDate, "Payment date is required."); settleDate.focus(); return; }
      clearFieldError(settleAmount);
      clearFieldError(settleDate);
      budgetStatus.textContent = "";
      budgetStatus.className = "muted";
      const btn = settleForm.querySelector('button[type="submit"]');
      await withLoading(btn, "Saving…", async () => {
        try {
          const res = await fetch(`/api/households/${HID}/settlements`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              from_user_id: settleFrom.value,
              to_user_id: settleTo.value,
              amount_cents,
              date: settleDate.value,
            }),
          });
          if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            budgetStatus.textContent = data?.error?.message || "Failed to record payment.";
            budgetStatus.className = "error";
            return;
          }
          settleAmount.value = "";
          clearFieldError(settleAmount);
          clearFieldError(settleDate);
          loadBudget();
        } catch {
          budgetStatus.textContent = "Failed to record payment.";
          budgetStatus.className = "error";
        }
      });
    });

    budgetMonth.addEventListener("change", () => {
      BUDGET_MONTH = budgetMonth.value || BUDGET_MONTH;
      loadBudget();
    });
    monthPrev.addEventListener("click", () => shiftMonth(-1));
    monthNext.addEventListener("click", () => shiftMonth(1));

    limitAmount.addEventListener("input", () => clearFieldError(limitAmount));
    limitAmount.addEventListener("blur", () => { if (!limitAmount.value || Number(limitAmount.value) <= 0) setFieldError(limitAmount, "Enter a positive amount."); });

    limitForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const limit_cents = Math.round(Number(limitAmount.value) * 100);
      if (!limit_cents || limit_cents <= 0) { setFieldError(limitAmount, "Enter a positive amount."); limitAmount.focus(); return; }
      clearFieldError(limitAmount);
      const month = BUDGET_MONTH;
      const category_id = Number(limitCategory.value);
      budgetStatus.textContent = "";
      budgetStatus.className = "muted";
      const btn = limitForm.querySelector('button[type="submit"]');
      await withLoading(btn, "Saving…", async () => {
        try {
        // Read the month's limits fresh so an existing one is updated rather than POSTed over (409).
        const current = await fetch(`/api/households/${HID}/budgets?month=${month}`).then((r) => r.json()).catch(() => ({}));
        const existing = (current.budgets || []).find((l) => l.category_id === category_id);
        const res = await fetch(existing ? `/api/households/${HID}/budgets/${existing.id}` : `/api/households/${HID}/budgets`, {
          method: existing ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(existing ? { limit_cents } : { category_id, month, limit_cents }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          budgetStatus.textContent = data?.error?.message || "Failed to save limit.";
          budgetStatus.className = "error";
          return;
        }
        limitAmount.value = "";
        clearFieldError(limitAmount);
        loadBudget();
      } catch {
        budgetStatus.textContent = "Failed to save limit.";
        budgetStatus.className = "error";
      }
      });
    });

    async function deleteExpense(id, btn) {
      if (!confirm("Delete this expense?")) return;
      await withLoading(btn, "Removing…", async () => {
        const res = await fetch(`/api/households/${HID}/expenses/${id}`, { method: "DELETE" });
        if (!res.ok) {
          budgetStatus.textContent = "Failed to delete expense.";
          budgetStatus.className = "error";
          return;
        }
        loadBudget();
      });
    }

    expenseAmount.addEventListener("input", () => clearFieldError(expenseAmount));
    expenseAmount.addEventListener("blur", () => { if (!isRequiredValid(expenseAmount)) setFieldError(expenseAmount, "Enter a positive amount."); });
    expenseDate.addEventListener("input", () => clearFieldError(expenseDate));
    expenseDate.addEventListener("blur", () => { if (!expenseDate.value) setFieldError(expenseDate, "Date is required."); });
    expenseForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const amount_cents = Math.round(Number(expenseAmount.value) * 100);
      if (!amount_cents || amount_cents <= 0) { setFieldError(expenseAmount, "Enter a positive amount."); expenseAmount.focus(); return; }
      if (!expenseDate.value) { setFieldError(expenseDate, "Date is required."); expenseDate.focus(); return; }
      clearFieldError(expenseAmount);
      clearFieldError(expenseDate);
      budgetStatus.textContent = "";
      budgetStatus.className = "muted";
      const btn = expenseForm.querySelector('button[type="submit"]');
      await withLoading(btn, "Saving…", async () => {
        try {
          const res = await fetch(`/api/households/${HID}/expenses`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              amount_cents,
              date: expenseDate.value,
              category_id: Number(expenseCategory.value),
              payer_id: expensePayer.value || undefined,
              recurrence: expenseRecurrence.value && expenseRecurrence.value !== "none" ? expenseRecurrence.value : undefined,
              remind_at: expenseRemind.value || undefined,
            }),
          });
          if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            budgetStatus.textContent = data?.error?.message || "Failed to add expense.";
            budgetStatus.className = "error";
            return;
          }
          expenseAmount.value = "";
          expenseRecurrence.value = "none";
          expenseRemind.value = "";
          clearFieldError(expenseAmount);
          clearFieldError(expenseDate);
          loadBudget();
        } catch {
          budgetStatus.textContent = "Failed to add expense.";
          budgetStatus.className = "error";
        }
      });
    });

    async function toggle(id, completed) {
      await fetch(`/api/households/${HID}/tasks/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ completed }),
      });
      load();
    }

    titleInput.addEventListener("input", () => clearFieldError(titleInput));
    titleInput.addEventListener("blur", () => { if (!isRequiredValid(titleInput)) setFieldError(titleInput, "Title is required."); });
    addForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const title = titleInput.value.trim();
      if (!title) { setFieldError(titleInput, "Title is required."); titleInput.focus(); return; }
      clearFieldError(titleInput);
      const btn = addForm.querySelector('button[type="submit"]');
      const body = { title, priority: prioritySelect.value, recurrence: recurrenceSelect.value };
      if (assigneeSelect.value) body.assignee_id = assigneeSelect.value;
      if (dueInput.value) body.due_at = dueInput.value;
      await withLoading(btn, "Saving…", async () => {
        try {
          await fetch(`/api/households/${HID}/tasks`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          });
          titleInput.value = "";
          dueInput.value = "";
          clearFieldError(titleInput);
          load();
        } catch {
          status.textContent = "Failed to add task.";
          status.className = "error";
        }
      });
    });

    householdSelect.addEventListener("change", async () => {
      HID = householdSelect.value;
      saveHousehold(HID);
      list.replaceChildren();
      await loadMembers();
      load();
      loadBudget();
      loadInventory();
      loadCalendar();
    });

    for (const select of [filterAssignee, filterStatus, filterPriority, filterDue]) {
      select.addEventListener("change", load);
    }

    newHouseholdBtn.addEventListener("click", createHousehold);

    settingsName.addEventListener("input", () => clearFieldError(settingsName));
    settingsName.addEventListener("blur", () => { if (!isRequiredValid(settingsName)) setFieldError(settingsName, "Name is required."); });
    settingsForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!settingsName.value.trim()) { setFieldError(settingsName, "Name is required."); settingsName.focus(); return; }
      clearFieldError(settingsName);
      status.textContent = "";
      const btn = settingsForm.querySelector('button[type="submit"]');
      await withLoading(btn, "Saving…", async () => {
        try {
          const res = await fetch(`/api/households/${encodeURIComponent(HID)}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              name: settingsName.value.trim(),
              currency: settingsCurrency.value.trim(),
              timezone: settingsTz.value,
              week_start: settingsWeekStart.value,
            }),
          });
          if (!res.ok) {
            status.textContent = "Failed to save settings.";
            status.className = "error";
            return;
          }
          const data = await res.json();
          const idx = HOUSEHOLDS.findIndex((h) => h.id === HID);
          if (idx >= 0) HOUSEHOLDS[idx] = { ...HOUSEHOLDS[idx], ...data.household };
          populateHouseholds();
          status.textContent = "Settings saved.";
          status.className = "muted";
        } catch {
          status.textContent = "Failed to save settings.";
          status.className = "error";
        }
      });
    });

    function download(name, content, type) {
      const blob = new Blob([content], { type });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
    }

    exportBtn.addEventListener("click", async () => {
      await withLoading(exportBtn, "Exporting…", async () => {
        const res = await fetch(`/api/households/${encodeURIComponent(HID)}?export&format=json`);
        const data = await res.json();
        download(`household-${HID}.json`, JSON.stringify(data, null, 2), "application/json");
      });
    });

    exportCsvBtn.addEventListener("click", async () => {
      await withLoading(exportCsvBtn, "Exporting…", async () => {
        const res = await fetch(`/api/households/${encodeURIComponent(HID)}?export&format=csv`);
        const text = await res.text();
        download(`tasks-${HID}.csv`, text, "text/csv");
      });
    });

    inviteEmail.addEventListener("input", () => clearFieldError(inviteEmail));
    inviteEmail.addEventListener("blur", () => {
      const v = inviteEmail.value.trim();
      if (v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) setFieldError(inviteEmail, "Enter a valid email address.");
    });
    inviteForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const emailVal = inviteEmail.value.trim();
      if (emailVal && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailVal)) { setFieldError(inviteEmail, "Enter a valid email address."); inviteEmail.focus(); return; }
      clearFieldError(inviteEmail);
      inviteResult.textContent = "";
      const btn = inviteForm.querySelector('button[type="submit"]');
      await withLoading(btn, "Inviting…", async () => {
        try {
          const res = await fetch(`/api/households/${HID}/invites`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              email: inviteEmail.value.trim() || undefined,
              role: inviteRole.value,
            }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            inviteResult.textContent = data?.error?.message || "Failed to invite.";
            inviteResult.className = "error";
            return;
          }
          const token = data.invite.id;
          const link = `${location.origin}/?invite=${encodeURIComponent(token)}`;
          inviteResult.textContent = `Invite created. Share: ${link}`;
          inviteResult.className = "muted";
          inviteEmail.value = "";
          clearFieldError(inviteEmail);
        } catch {
          inviteResult.textContent = "Failed to invite.";
          inviteResult.className = "error";
        }
      });
    });

    async function acceptInviteFromUrl() {
      const params = new URLSearchParams(location.search);
      const token = params.get("invite");
      if (!token) return;
      try {
        const res = await fetch(`/api/invites/${encodeURIComponent(token)}/accept`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
        });
        if (res.ok) {
          history.replaceState({}, "", location.pathname);
          const householdsRes = await fetch("/api/households");
          const hd = await householdsRes.json().catch(() => ({}));
          HOUSEHOLDS = hd.households || [];
          populateHouseholds();
          if (HOUSEHOLDS.length) {
            HID = HOUSEHOLDS[HOUSEHOLDS.length - 1].id;
            saveHousehold(HID);
            householdSelect.value = HID;
          }
          await loadMembers();
          loadBudget();
          status.textContent = "Invite accepted.";
          status.className = "muted";
        } else {
          const data = await res.json().catch(() => ({}));
          status.textContent = data?.error?.message || "Failed to accept invite.";
          status.className = "error";
        }
      } catch {
        status.textContent = "Failed to accept invite.";
        status.className = "error";
      }
    }

    // Mobile section nav: scroll-spy + keyboard navigation (NFR-012, NFR-013).
    (function setupSectionNav() {
      const nav = document.querySelector(".section-nav");
      if (!nav) return;
      const links = Array.from(nav.querySelectorAll("a[href^='#']"));
      const sections = links
        .map((a) => document.querySelector(a.getAttribute("href")))
        .filter(Boolean);
      const setActive = (id) => {
        for (const a of links) {
          if (a.getAttribute("href") === `#${id}`) a.setAttribute("aria-current", "true");
          else a.removeAttribute("aria-current");
        }
      };
      if ("IntersectionObserver" in window) {
        const obs = new IntersectionObserver((entries) => {
          for (const e of entries) {
            if (e.isIntersecting) setActive(e.target.id);
          }
        }, { rootMargin: "-40% 0px -50% 0px", threshold: 0 });
        for (const s of sections) obs.observe(s);
      }
      nav.addEventListener("keydown", (e) => {
        const idx = links.indexOf(document.activeElement);
        if (idx < 0) return;
        let next = idx;
        if (e.key === "ArrowRight" || e.key === "ArrowDown") next = (idx + 1) % links.length;
        else if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = (idx - 1 + links.length) % links.length;
        else if (e.key === "Home") next = 0;
        else if (e.key === "End") next = links.length - 1;
        else return;
        e.preventDefault();
        links[next].focus();
      });
    })();

    initAuth();
