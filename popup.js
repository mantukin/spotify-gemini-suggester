document.addEventListener('DOMContentLoaded', function () {
    const mainSection = document.getElementById('main-section');
    const mainLayoutDiv = document.querySelector('.main-layout');
    const settingsSection = document.getElementById('settings-section');

    const settingsIcon = document.getElementById('settings-icon');
    const backToMainButton = document.getElementById('back-to-main');
    const saveSettingsButton = document.getElementById('save-settings');

    const geminiApiKeyInput = document.getElementById('gemini-api-key');
    const spotifyClientIdInput = document.getElementById('spotify-client-id');
    const spotifyClientSecretInput = document.getElementById('spotify-client-secret');

    const primaryModelSelect = document.getElementById('primary-model');
    const fallbackModelSelect = document.getElementById('fallback-model');

    const spotifyOnlyModeCheckbox = document.getElementById('spotify-only-mode');
    const spotifyOnlyLabel = document.getElementById('spotify-only-label');
    const spotifyOnlyHint = document.getElementById('spotify-only-hint');
    const geminiSettingsGroup = document.getElementById('gemini-settings-group');
    const suggestByTextSection = document.getElementById('suggest-by-text-section');
    let isSpotifyOnlyMode = false;

    const randomizeCriteriaIcon = document.getElementById('randomize-criteria-icon');
    const githubLink = document.getElementById('github-link');

    const decadeSelect = document.getElementById('decade');
    const trackTypeSelect = document.getElementById('track-type');

    const genreSelect = document.getElementById('genre');
    const moodSelect = document.getElementById('mood');
    const rhythmSelect = document.getElementById('rhythm');

    const languageCriteriaSelect = document.getElementById('language-criteria');

    const vocalInstrumentalSwitch = document.getElementById('vocal-instrumental-switch');
    const vocalInstrumentalSpans = vocalInstrumentalSwitch.querySelectorAll('span');
    const suggestCriteriaButton = document.getElementById('suggest-criteria');

    const exampleTypeSelect = document.getElementById('example-type');
    const exampleTextarea = document.getElementById('example-text');
    const clearExampleTextButton = document.getElementById('clear-example-text');

    const languageExampleSelect = document.getElementById('language-example');

    const suggestExampleButton = document.getElementById('suggest-example');

    const suggestionResultDiv = document.getElementById('suggestion-result');
    const suggestionContentDiv = document.getElementById('suggestion-content');
    const suggestionPlaceholder = document.getElementById('suggestion-placeholder');
    const trackDetailsDiv = document.getElementById('track-details');
    const trackImage = document.getElementById('track-image');
    const trackTitle = document.getElementById('track-title');
    const trackArtist = document.getElementById('track-artist');
    const playTrackButton = document.getElementById('play-track');
    const suggestSimilarTrackButton = document.getElementById('suggest-similar-track');

    const loadingContainer = document.getElementById('loading-container');
    const loadingSpinner = document.getElementById('loading-spinner');
    const loadingText = document.getElementById('loading-text');

    const historySectionDiv = document.getElementById('history-section');
    const historyTabs = document.querySelectorAll('.history-tab');
    const historyListDiv = document.getElementById('history-list');
    const recentlyPlayedListDiv = document.getElementById('recently-played-list');
    const noHistoryMessage = document.getElementById('no-history');
    const clearHistoryButton = document.getElementById('clear-history');
    const clearHistoryContainer = document.querySelector('.clear-history-container');

    const errorDiv = document.getElementById('error');

    let suggestedTrack = null;
    let currentHistory = [];
    let recentlyPlayedTracks = [];
    let recentlyPlayedLoaded = false;
    let currentVocalInstrumentalState = 'any';
    let randomizationOptions = {};
    let collapsedGroupsState = {};

    // Storage for the real Gemini API key to allow partial masking in the UI
    let realGeminiApiKey = '';
    // Storage for the real Spotify Client Secret
    let realSpotifyClientSecret = '';

    const STORAGE_KEY = 'spotifyGeminiPreferences';
    const SETTINGS_KEY = 'spotifyGeminiSettings';
    const LAST_SUGGESTION_STORAGE_KEY = 'spotifyGeminiLastSuggestion';
    const EXAMPLE_TEXT_STORAGE_KEY = 'spotifyGeminiExampleText';

    const DISPLAY_HISTORY_LIMIT = 20;
    const DICE_ANIMATION_DURATION = 600;

    // --- Spotify Only Mode Logic ---
    function applySpotifyOnlyMode(enabled) {
        isSpotifyOnlyMode = enabled;
        spotifyOnlyModeCheckbox.checked = enabled;
        spotifyOnlyLabel.textContent = enabled ? 'ON' : 'OFF';
        spotifyOnlyLabel.classList.toggle('active-label', enabled);
        spotifyOnlyHint.style.display = enabled ? 'block' : 'none';
        geminiSettingsGroup.classList.toggle('spotify-only-disabled', enabled);

        // NOTE: Decade is NOT greyed out because Search API supports year: filter

        // Mood and Rhythm are NOT supported by Search API (no audio features)
        const moodRow = moodSelect.closest('.control-row');
        if (moodRow) moodRow.classList.toggle('spotify-only-disabled-criteria', enabled);
        const rhythmRow = rhythmSelect.closest('.control-row');
        if (rhythmRow) rhythmRow.classList.toggle('spotify-only-disabled-criteria', enabled);

        // Language criteria
        const langRow = languageCriteriaSelect.closest('.language-control');
        if (langRow) langRow.classList.toggle('spotify-only-disabled-criteria', enabled);

        // Suggest by Text section + HR separator
        if (suggestByTextSection) suggestByTextSection.classList.toggle('spotify-only-disabled-criteria', enabled);
        const hrSeparator = suggestByTextSection ? suggestByTextSection.previousElementSibling : null;
        if (hrSeparator && hrSeparator.tagName === 'HR') hrSeparator.classList.toggle('spotify-only-hidden', enabled);

        // Disable the suggest-example button and related controls
        if (enabled) {
            suggestExampleButton.disabled = true;
            exampleTypeSelect.disabled = true;
            exampleTextarea.disabled = true;
            languageExampleSelect.disabled = true;
            languageCriteriaSelect.disabled = true;
        } else {
            // Re-enable only if not in loading state
            if (loadingContainer.style.display === 'none') {
                suggestExampleButton.disabled = false;
                exampleTypeSelect.disabled = false;
                exampleTextarea.disabled = false;
                languageExampleSelect.disabled = false;
                languageCriteriaSelect.disabled = false;
            }
        }
        console.log('Spotify Only Mode:', enabled);
    }

    spotifyOnlyModeCheckbox.addEventListener('change', function () {
        applySpotifyOnlyMode(this.checked);
    });

    function maskApiKey(key) {
        if (!key || key.length <= 10) return key;
        return key.substring(0, 6) + '...' + key.substring(key.length - 4);
    }

    // --- Masking Logic for Gemini API Key ---
    geminiApiKeyInput.addEventListener('focus', () => {
        geminiApiKeyInput.value = realGeminiApiKey;
    });

    geminiApiKeyInput.addEventListener('blur', () => {
        geminiApiKeyInput.value = maskApiKey(realGeminiApiKey);
    });

    geminiApiKeyInput.addEventListener('input', (e) => {
        realGeminiApiKey = e.target.value;
    });

    // --- Masking Logic for Spotify Client Secret ---
    spotifyClientSecretInput.addEventListener('focus', () => {
        spotifyClientSecretInput.value = realSpotifyClientSecret;
    });

    spotifyClientSecretInput.addEventListener('blur', () => {
        spotifyClientSecretInput.value = maskApiKey(realSpotifyClientSecret);
    });

    spotifyClientSecretInput.addEventListener('input', (e) => {
        realSpotifyClientSecret = e.target.value;
    });

    function setAllControlsDisabled(disabled) {
        suggestCriteriaButton.disabled = disabled;
        suggestExampleButton.disabled = disabled;

        historyListDiv.classList.toggle('disabled-during-loading', disabled);
        recentlyPlayedListDiv.classList.toggle('disabled-during-loading', disabled);
        historyTabs.forEach(tab => tab.classList.toggle('control-disabled-visual', disabled));

        document.querySelectorAll('.custom-dropdown').forEach(dd => {
            dd.classList.toggle('control-disabled-visual', disabled);
        });

        languageCriteriaSelect.disabled = disabled;
        randomizeCriteriaIcon.classList.toggle('control-disabled-visual', disabled);
        vocalInstrumentalSwitch.classList.toggle('control-disabled-visual', disabled);

        exampleTypeSelect.disabled = disabled;
        exampleTextarea.disabled = disabled;
        languageExampleSelect.disabled = disabled;

        settingsIcon.classList.toggle('control-disabled-visual', disabled); // Disable settings while loading

        if (disabled) {
            playTrackButton.disabled = true;
            suggestSimilarTrackButton.disabled = true;
            clearHistoryButton.disabled = true;
            clearExampleTextButton.disabled = true;
        } else {
            playTrackButton.disabled = (trackDetailsDiv.style.display === 'none' || errorDiv.style.display === 'block');
            suggestSimilarTrackButton.disabled = (trackDetailsDiv.style.display === 'none' || errorDiv.style.display === 'block');
            clearHistoryButton.disabled = (currentHistory.length === 0);
            toggleClearButton();
        }
    }

    function savePreferences() {
        const preferences = {
            decade: decadeSelect.value,
            trackType: trackTypeSelect.value,
            genre: genreSelect.value,
            mood: moodSelect.value,
            rhythm: rhythmSelect.value,
            languageCriteria: languageCriteriaSelect.value,
            vocalInstrumentalState: currentVocalInstrumentalState,
            exampleQueryType: exampleTypeSelect.value,
            languageExample: languageExampleSelect.value,
            randomizationOptions: randomizationOptions,
            collapsedGroups: collapsedGroupsState
        };
        chrome.storage.local.set({ [STORAGE_KEY]: preferences });
        console.log("Preferences saved:", preferences);
    }

    // Promisified loadPreferences
    function loadPreferences() {
        return new Promise((resolve) => {
            chrome.storage.local.get([STORAGE_KEY, SETTINGS_KEY], (result) => {
                const preferences = result[STORAGE_KEY];
                if (preferences) {
                    console.log("Preferences loaded:", preferences);
                    randomizationOptions = preferences.randomizationOptions || {};
                    collapsedGroupsState = preferences.collapsedGroups || {};

                    document.querySelectorAll('.custom-dropdown').forEach(dropdown => {
                        const selectId = dropdown.dataset.targetSelect;
                        const select = document.getElementById(selectId);
                        if (select && preferences[selectId] !== undefined) {
                            select.value = preferences[selectId];
                        }
                    });

                    if (languageCriteriaSelect) languageCriteriaSelect.value = preferences.languageCriteria || 'any';
                    currentVocalInstrumentalState = preferences.vocalInstrumentalState || 'any';
                    updateVocalInstrumentalSwitchUI(currentVocalInstrumentalState);
                    if (exampleTypeSelect) exampleTypeSelect.value = preferences.exampleQueryType || 'similar';
                    if (languageExampleSelect) languageExampleSelect.value = preferences.languageExample || 'any';
                } else {
                    console.log("No saved preferences found. Using defaults.");
                    if (languageCriteriaSelect) languageCriteriaSelect.value = 'any';
                    currentVocalInstrumentalState = 'any';
                    updateVocalInstrumentalSwitchUI(currentVocalInstrumentalState);
                    if (exampleTypeSelect) exampleTypeSelect.value = 'similar';
                    if (languageExampleSelect) languageExampleSelect.value = 'any';
                }
                initializeAllCustomDropdowns();

                // Load Settings
                const settings = result[SETTINGS_KEY];
                if (settings) {
                    if (settings.apiKey) {
                        realGeminiApiKey = settings.apiKey;
                        geminiApiKeyInput.value = maskApiKey(realGeminiApiKey);
                    }
                    if (settings.spotifyClientId) spotifyClientIdInput.value = settings.spotifyClientId;
                    if (settings.spotifyClientSecret) {
                        realSpotifyClientSecret = settings.spotifyClientSecret;
                        spotifyClientSecretInput.value = maskApiKey(realSpotifyClientSecret);
                    }
                    if (settings.primaryModel) primaryModelSelect.value = settings.primaryModel;
                    if (settings.fallbackModel) fallbackModelSelect.value = settings.fallbackModel;
                    if (settings.spotifyOnlyMode !== undefined) {
                        applySpotifyOnlyMode(settings.spotifyOnlyMode);
                    }
                }
                resolve();
            });
        });
    }

    // Promisified loadLastSuggestion
    function loadLastSuggestion() {
        return new Promise((resolve) => {
            chrome.storage.local.get(LAST_SUGGESTION_STORAGE_KEY, (result) => {
                const lastSuggestion = result[LAST_SUGGESTION_STORAGE_KEY];
                if (lastSuggestion && lastSuggestion.track) {
                    console.log("Last suggested track loaded:", lastSuggestion.track);
                    suggestedTrack = lastSuggestion.track;
                    displaySuggestion(suggestedTrack);
                } else {
                    console.log("No last suggested track found.");
                    showSuggestionPlaceholder("Ready to suggest music!");
                }
                resolve();
            });
        });
    }

    function saveLastSuggestion(track) {
        chrome.storage.local.set({ [LAST_SUGGESTION_STORAGE_KEY]: { track: track } });
        console.log("Last suggested track saved:", track);
    }

    // Promisified loadExampleText
    function loadExampleText() {
        return new Promise((resolve) => {
            chrome.storage.local.get(EXAMPLE_TEXT_STORAGE_KEY, (result) => {
                const exampleText = result[EXAMPLE_TEXT_STORAGE_KEY];
                if (exampleText && exampleText.text !== undefined) {
                    exampleTextarea.value = exampleText.text;
                    console.log("Example text loaded:", exampleText.text);
                } else {
                    console.log("No saved example text found.");
                    exampleTextarea.value = '';
                }
                toggleClearButton();
                resolve();
            });
        });
    }

    function saveExampleText() {
        chrome.storage.local.set({ [EXAMPLE_TEXT_STORAGE_KEY]: { text: exampleTextarea.value.trim() } });
    }

    function displayHistory(historyItems) {
        currentHistory = historyItems || [];
        historyListDiv.innerHTML = '';

        if (currentHistory.length === 0) {
            historyListDiv.innerHTML = '<p id="no-history">History is empty.</p>';
            clearHistoryButton.style.display = 'none';
            clearHistoryButton.disabled = true;
        } else {
            clearHistoryButton.style.display = 'block';
            currentHistory.slice().reverse().slice(0, DISPLAY_HISTORY_LIMIT).forEach((item) => {
                const historyItemDiv = document.createElement('div');
                historyItemDiv.classList.add('history-item');
                historyItemDiv.dataset.trackId = item.id;
                historyItemDiv.innerHTML = `
                <p><strong>${item.title || 'N/A'}</strong></p>
                <p>${item.artist || 'N/A'}</p>
              `;
                historyItemDiv.addEventListener('click', function () {
                    if (loadingContainer.style.display !== 'none' || historyListDiv.classList.contains('disabled-during-loading')) return;

                    const trackId = this.dataset.trackId;
                    if (trackId && trackId !== 'null' && trackId !== 'undefined') {
                        console.log("History item clicked. Requesting details for track ID:", trackId);
                        showLoading("Loading track details...");
                        hideError();
                        chrome.runtime.sendMessage({ action: "get_track_details", trackId: trackId });
                    } else {
                        console.warn("Clicked history item has no valid track ID:", item);
                        showSuggestionPlaceholder("No details for this track.");
                        displayError("Failed to load details for this track (no ID).");
                    }
                });
                historyListDiv.appendChild(historyItemDiv);
            });
        }
        if (loadingContainer.style.display === 'none') {
            clearHistoryButton.disabled = (currentHistory.length === 0);
        }
    }

    function displayRecentlyPlayed(tracks) {
        recentlyPlayedTracks = tracks || [];
        recentlyPlayedListDiv.innerHTML = '';

        if (recentlyPlayedTracks.length === 0) {
            recentlyPlayedListDiv.innerHTML = '<p class="no-items-placeholder">No recently played tracks found.</p>';
        } else {
            recentlyPlayedTracks.forEach(track => {
                const trackItemDiv = document.createElement('div');
                trackItemDiv.classList.add('history-item');
                trackItemDiv.dataset.trackId = track.id;
                trackItemDiv.innerHTML = `
                <p><strong>${track.name || 'N/A'}</strong></p>
                <p>${track.artist || 'N/A'}</p>
              `;
                trackItemDiv.addEventListener('click', function () {
                    if (loadingContainer.style.display !== 'none' || recentlyPlayedListDiv.classList.contains('disabled-during-loading')) return;
                    const trackId = this.dataset.trackId;
                    if (trackId && trackId !== 'null' && trackId !== 'undefined') {
                        showLoading("Loading track details...");
                        hideError();
                        chrome.runtime.sendMessage({ action: "get_track_details", trackId: trackId });
                    } else {
                        console.warn("Clicked recently played item has no valid track ID:", track);
                        showSuggestionPlaceholder("No details for this track.");
                        displayError("Failed to load details for this track (no ID).");
                    }
                });
                recentlyPlayedListDiv.appendChild(trackItemDiv);
            });
        }
    }

    clearHistoryButton.addEventListener('click', function () {
        if (loadingContainer.style.display !== 'none' || clearHistoryButton.disabled) return;
        if (confirm("Are you sure you want to clear the suggestion history?")) {
            chrome.runtime.sendMessage({ action: "clear_history" });
        }
    });

    function updateVocalInstrumentalSwitchUI(newState) {
        vocalInstrumentalSpans.forEach(span => {
            span.classList.toggle('active', span.dataset.value === newState);
        });
    }

    vocalInstrumentalSpans.forEach(span => {
        span.addEventListener('click', function () {
            if (loadingContainer.style.display !== 'none' || vocalInstrumentalSwitch.classList.contains('control-disabled-visual')) {
                return;
            }
            const newState = this.dataset.value;
            if (newState !== currentVocalInstrumentalState) {
                currentVocalInstrumentalState = newState;
                updateVocalInstrumentalSwitchUI(newState);
                savePreferences();
                console.log("Vocal/Instrumental state changed to:", newState);
            }
        });
    });

    function randomizeCriteria() {
        console.log("Randomizing criteria...");

        // In Spotify Only mode, skip mood and rhythm (not supported by Search API)
        const criteriaToRandomize = isSpotifyOnlyMode
            ? ['decade', 'track-type', 'genre']
            : ['decade', 'track-type', 'genre', 'mood', 'rhythm'];

        criteriaToRandomize.forEach(criterion => {
            const enabledOptions = [];
            if (randomizationOptions[criterion]) {
                for (const [value, isEnabled] of Object.entries(randomizationOptions[criterion])) {
                    if (isEnabled && value !== '') {
                        enabledOptions.push(value);
                    }
                }
            }

            const select = document.getElementById(criterion);
            if (enabledOptions.length > 0) {
                const randomIndex = Math.floor(Math.random() * enabledOptions.length);
                const randomValue = enabledOptions[randomIndex];
                select.value = randomValue;
            } else {
                select.value = "";
            }
            updateCustomDropdownUI(select);
        });

        const randomSwitchIndex = Math.floor(Math.random() * 3);
        const switchStates = ['vocal', 'any', 'instrumental'];
        currentVocalInstrumentalState = switchStates[randomSwitchIndex];
        updateVocalInstrumentalSwitchUI(currentVocalInstrumentalState);

        console.log(`Randomized to: Decade=${decadeSelect.value}, Type=${trackTypeSelect.value}, Genre=${genreSelect.value}, Mood=${moodSelect.value}, Rhythm=${rhythmSelect.value}, Vocal/Instr=${currentVocalInstrumentalState}`);
    }

    // --- Custom Dropdown Logic ---
    function initializeAllCustomDropdowns() {
        document.querySelectorAll('.custom-dropdown').forEach(dropdownWrapper => {
            const selectId = dropdownWrapper.dataset.targetSelect;
            const selectElement = document.getElementById(selectId);
            if (!selectElement) return;

            if (!randomizationOptions[selectId]) {
                randomizationOptions[selectId] = {};
                Array.from(selectElement.options).forEach(option => {
                    if (option.value) randomizationOptions[selectId][option.value] = true;
                });
            }
            if (!collapsedGroupsState[selectId]) {
                collapsedGroupsState[selectId] = {};
            }

            let optionsHtml = '';
            const children = Array.from(selectElement.children);
            const groupState = collapsedGroupsState[selectId] || {};

            children.forEach(child => {
                if (child.tagName === 'OPTGROUP') {
                    let isCollapsed;
                    if (groupState[child.label] !== undefined) {
                        isCollapsed = groupState[child.label] === true;
                    } else {
                        isCollapsed = (selectId === 'genre');
                    }
                    const allOptionsInGroup = Array.from(child.children);
                    const allValuesInGroup = allOptionsInGroup.map(opt => opt.value);
                    const isGroupChecked = allValuesInGroup.every(val => randomizationOptions[selectId]?.[val] ?? true);

                    optionsHtml += `
                    <div class="dropdown-optgroup ${isCollapsed ? 'collapsed' : ''}" data-label="${child.label}">
                        <div class="dropdown-optgroup-title">
                            <input type="checkbox" class="optgroup-checkbox" ${isGroupChecked ? 'checked' : ''}>
                            <span>${child.label}</span>
                        </div>
                        <div class="optgroup-arrow"></div>
                    </div>`;
                    allOptionsInGroup.forEach(option => {
                        optionsHtml += createOptionHtml(option, selectId, isCollapsed);
                    });
                } else if (child.tagName === 'OPTION') {
                    optionsHtml += createOptionHtml(child, selectId, false);
                }
            });

            dropdownWrapper.innerHTML = `
            <div class="dropdown-selected">
                <span></span>
                <div class="arrow"></div>
            </div>
            <div class="dropdown-options">${optionsHtml}</div>
        `;

            updateCustomDropdownUI(selectElement);
            addDropdownEventListeners(dropdownWrapper, selectElement);
        });
    }

    function createOptionHtml(option, selectId, isCollapsed) {
        if (!option.value) return '';
        const isChecked = randomizationOptions[selectId]?.[option.value] ?? true;
        return `
        <div class="dropdown-option ${isCollapsed ? 'hidden-by-collapse' : ''}" data-value="${option.value}">
            <input type="checkbox" id="check-${selectId}-${option.value}" value="${option.value}" ${isChecked ? 'checked' : ''}>
            <label for="check-${selectId}-${option.value}">${option.textContent}</label>
        </div>
    `;
    }

    function addDropdownEventListeners(dropdownWrapper, selectElement) {
        const selected = dropdownWrapper.querySelector('.dropdown-selected');
        const optionsContainer = dropdownWrapper.querySelector('.dropdown-options');
        const selectId = selectElement.id;

        selected.addEventListener('click', (e) => {
            if (dropdownWrapper.classList.contains('control-disabled-visual') || e.target.closest('.dropdown-options')) return;

            document.querySelectorAll('.custom-dropdown.active').forEach(openDropdown => {
                if (openDropdown !== dropdownWrapper) openDropdown.classList.remove('active');
            });
            dropdownWrapper.classList.toggle('active');
        });

        optionsContainer.addEventListener('click', (e) => {
            const target = e.target;

            if (target.classList.contains('optgroup-checkbox')) {
                e.stopPropagation();
                const isGroupChecked = target.checked;
                const groupDiv = target.closest('.dropdown-optgroup');
                let nextEl = groupDiv.nextElementSibling;
                while (nextEl && nextEl.classList.contains('dropdown-option')) {
                    const checkbox = nextEl.querySelector('input[type="checkbox"]');
                    if (checkbox) {
                        checkbox.checked = isGroupChecked;
                        randomizationOptions[selectId][checkbox.value] = isGroupChecked;
                    }
                    nextEl = nextEl.nextElementSibling;
                }
                savePreferences();

            } else if (target.type === 'checkbox' && target.closest('.dropdown-option')) {
                e.stopPropagation();
                randomizationOptions[selectId][target.value] = target.checked;
                updateOptgroupCheckboxState(target);
                savePreferences();

            } else if (target.closest('.dropdown-optgroup')) {
                e.stopPropagation();
                const optgroupDiv = target.closest('.dropdown-optgroup');
                const label = optgroupDiv.dataset.label;
                const isCollapsed = optgroupDiv.classList.toggle('collapsed');

                if (!collapsedGroupsState[selectId]) collapsedGroupsState[selectId] = {};
                collapsedGroupsState[selectId][label] = isCollapsed;
                savePreferences();

                let nextEl = optgroupDiv.nextElementSibling;
                while (nextEl && nextEl.classList.contains('dropdown-option')) {
                    nextEl.classList.toggle('hidden-by-collapse', isCollapsed);
                    nextEl = nextEl.nextElementSibling;
                }
            } else if (target.tagName === 'LABEL') {
                const optionValue = target.parentElement.dataset.value;
                selectElement.value = optionValue;
                updateCustomDropdownUI(selectElement);
                dropdownWrapper.classList.remove('active');
                savePreferences();
            }
        });
    }

    function updateOptgroupCheckboxState(optionCheckbox) {
        const optionDiv = optionCheckbox.closest('.dropdown-option');
        if (!optionDiv) return;

        let previousEl = optionDiv.previousElementSibling;
        let optgroupDiv = null;
        while (previousEl) {
            if (previousEl.classList.contains('dropdown-optgroup')) {
                optgroupDiv = previousEl;
                break;
            }
            previousEl = previousEl.previousElementSibling;
        }
        if (!optgroupDiv) return;

        let allChecked = true;
        let nextEl = optgroupDiv.nextElementSibling;
        while (nextEl && nextEl.classList.contains('dropdown-option')) {
            const checkbox = nextEl.querySelector('input[type="checkbox"]');
            if (checkbox && !checkbox.checked) {
                allChecked = false;
                break;
            }
            nextEl = nextEl.nextElementSibling;
        }

        const groupCheckbox = optgroupDiv.querySelector('.optgroup-checkbox');
        if (groupCheckbox) groupCheckbox.checked = allChecked;
    }

    function updateCustomDropdownUI(selectElement) {
        const dropdownWrapper = document.querySelector(`.custom-dropdown[data-target-select="${selectElement.id}"]`);
        if (!dropdownWrapper) return;
        const selectedDisplay = dropdownWrapper.querySelector('.dropdown-selected span');
        const selectedOption = selectElement.options[selectElement.selectedIndex];
        if (selectedDisplay && selectedOption) {
            selectedDisplay.textContent = selectedOption.textContent;
        }
    }

    document.addEventListener('click', (e) => {
        if (!e.target.closest('.custom-dropdown')) {
            document.querySelectorAll('.custom-dropdown.active').forEach(dd => dd.classList.remove('active'));
        }
    });

    // --- Settings Interactions ---
    settingsIcon.addEventListener('click', function () {
        if (settingsIcon.classList.contains('control-disabled-visual')) return;

        if (settingsSection.style.display === 'flex') {
            // Close settings
            settingsSection.style.display = 'none';
            mainLayoutDiv.style.display = 'flex';
            randomizeCriteriaIcon.style.display = 'inline-block';
            githubLink.style.display = 'none';
        } else {
            // Open settings
            mainLayoutDiv.style.display = 'none';
            settingsSection.style.display = 'flex';
            randomizeCriteriaIcon.style.display = 'none';
            githubLink.style.display = 'inline-block';
        }
    });

    backToMainButton.addEventListener('click', function () {
        settingsSection.style.display = 'none';
        mainLayoutDiv.style.display = 'flex';
        randomizeCriteriaIcon.style.display = 'inline-block';
        githubLink.style.display = 'none';
    });

    saveSettingsButton.addEventListener('click', function () {
        const apiKey = realGeminiApiKey; // Use the stored real key, not the potentially masked input value
        const spotifyClientId = spotifyClientIdInput.value.trim();
        const spotifyClientSecret = realSpotifyClientSecret; // Use stored real secret
        const primaryModel = primaryModelSelect.value;
        const fallbackModel = fallbackModelSelect.value;
        const spotifyOnlyMode = spotifyOnlyModeCheckbox.checked;

        const settings = {
            apiKey: apiKey,
            spotifyClientId: spotifyClientId,
            spotifyClientSecret: spotifyClientSecret,
            primaryModel: primaryModel,
            fallbackModel: fallbackModel,
            spotifyOnlyMode: spotifyOnlyMode
        };

        chrome.storage.local.set({ [SETTINGS_KEY]: settings }, () => {
            console.log("Settings saved:", settings);
            applySpotifyOnlyMode(spotifyOnlyMode);
            settingsSection.style.display = 'none';
            mainLayoutDiv.style.display = 'flex';
            randomizeCriteriaIcon.style.display = 'inline-block';
            githubLink.style.display = 'none';
            alert("Settings saved successfully!");
        });
    });


    // --- Initialization ---

    // Initial disable
    setAllControlsDisabled(false); // Controls are potentially interactive but waiting for data state

    // Use Promise.all to wait for critical async data loading
    Promise.all([
        loadPreferences(),
        loadLastSuggestion(),
        loadExampleText()
    ]).then(() => {
        // Data is ready, show UI
        mainSection.classList.add('loaded');
        // Initial history load (less critical for layout stability but part of init)
        chrome.runtime.sendMessage({ action: "get_history" }, (response) => {
            if (chrome.runtime.lastError) {
                console.warn("Initial get_history failed:", chrome.runtime.lastError.message);
            }
        });
    });

    let saveTimeout;
    exampleTextarea.addEventListener('input', () => {
        clearTimeout(saveTimeout);
        saveTimeout = setTimeout(() => {
            saveExampleText();
            toggleClearButton();
        }, 300);
        toggleClearButton();
    });

    clearExampleTextButton.addEventListener('click', function () {
        if (clearExampleTextButton.disabled) return;
        exampleTextarea.value = '';
        clearTimeout(saveTimeout);
        saveExampleText();
        toggleClearButton();
        exampleTextarea.focus();
    });

    randomizeCriteriaIcon.addEventListener('click', function () {
        if (randomizeCriteriaIcon.classList.contains('rolling') ||
            loadingContainer.style.display !== 'none' ||
            randomizeCriteriaIcon.classList.contains('control-disabled-visual')) {
            return;
        }
        randomizeCriteriaIcon.classList.add('rolling');
        setTimeout(() => {
            randomizeCriteria();
            savePreferences();
        }, DICE_ANIMATION_DURATION);
        setTimeout(() => {
            randomizeCriteriaIcon.classList.remove('rolling');
        }, DICE_ANIMATION_DURATION + 50);
    });

    function toggleClearButton() {
        const isDisabled = exampleTextarea.disabled || loadingContainer.style.display !== 'none';
        if (exampleTextarea.value.trim() === '' || isDisabled) {
            clearExampleTextButton.style.display = 'none';
            clearExampleTextButton.disabled = true;
        } else {
            clearExampleTextButton.style.display = 'flex';
            clearExampleTextButton.disabled = false;
        }
    }

    historyTabs.forEach(tab => {
        tab.addEventListener('click', function () {
            if (this.classList.contains('active') || this.classList.contains('control-disabled-visual')) return;

            historyTabs.forEach(t => t.classList.remove('active'));
            document.querySelectorAll('.history-pane').forEach(p => p.classList.remove('active'));

            this.classList.add('active');
            const tabName = this.dataset.tab;
            document.querySelector(`.history-pane[id*="${tabName}"]`).classList.add('active');

            clearHistoryContainer.style.display = (tabName === 'history') ? 'block' : 'none';

            if (tabName === 'recent' && !recentlyPlayedLoaded) {
                recentlyPlayedListDiv.innerHTML = '<p class="no-items-placeholder">Loading...</p>';
                chrome.runtime.sendMessage({ action: "get_recently_played" });
            }
        });
    });

    // Event listeners for saving preferences
    languageCriteriaSelect.addEventListener('change', savePreferences);
    exampleTypeSelect.addEventListener('change', savePreferences);
    languageExampleSelect.addEventListener('change', savePreferences);

    // --- Message Listener ---
    chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
        console.log("Popup received message:", request.action, request);
        try {
            if (request.action === "suggestion_result") {
                hideLoading();
                setAllControlsDisabled(false);
                suggestedTrack = request.track;
                if (suggestedTrack) {
                    saveLastSuggestion(suggestedTrack);
                    displaySuggestion(suggestedTrack);
                } else {
                    showSuggestionPlaceholder("Failed to display suggestion.");
                    displayError("Suggestion received, but track data is invalid.");
                }
                if (request.history) {
                    displayHistory(request.history);
                } else {
                    chrome.runtime.sendMessage({ action: "get_history" });
                }
            } else if (request.action === "suggestion_error") {
                hideLoading();
                setAllControlsDisabled(false);
                suggestedTrack = null;
                showSuggestionPlaceholder("Error getting suggestion.");
                displayError(request.message);
                chrome.runtime.sendMessage({ action: "get_history" });
            } else if (request.action === "playback_error") {
                displayError(request.message);
            } else if (request.action === "loading_update") {
                if (loadingContainer.style.display !== 'none') {
                    updateLoadingMessage(request.message);
                }
            } else if (request.action === "update_history") {
                displayHistory(request.history);
                if (clearHistoryButton && loadingContainer.style.display === 'none') {
                    clearHistoryButton.disabled = (currentHistory.length === 0);
                }
            } else if (request.action === "recently_played_result") {
                recentlyPlayedLoaded = true;
                displayRecentlyPlayed(request.tracks);
            } else if (request.action === "recently_played_error") {
                recentlyPlayedLoaded = true;
                recentlyPlayedListDiv.innerHTML = `<p class="no-items-placeholder" style="color: #ff6347;">${request.message}</p>`;
            }
        } catch (e) {
            console.error("Error processing message in popup:", request.action, e);
            hideLoading();
            setAllControlsDisabled(false);
            showSuggestionPlaceholder("Critical Error.");
            displayError(`Critical error in popup: ${e.message || e}`);
            chrome.runtime.sendMessage({ action: "get_history" });
        }
        return true;
    });

    suggestCriteriaButton.addEventListener('click', function () {
        if (suggestCriteriaButton.disabled) return;
        const genre = genreSelect.value;
        const mood = moodSelect.value;
        const rhythm = rhythmSelect.value;
        const vocalPreference = currentVocalInstrumentalState;
        const trackType = trackTypeSelect.value;

        if (isSpotifyOnlyMode) {
            // Spotify Only mode: use Search API directly
            const decade = decadeSelect.value;
            showLoading("Rolling on Spotify...");
            hideError();
            chrome.runtime.sendMessage({
                action: "suggest_track_spotify_only",
                criteria: { genre, mood, rhythm },
                trackType: trackType,
                vocalPreference: vocalPreference,
                decade: decade
            });
        } else {
            // AI mode: use Gemini
            const language = languageCriteriaSelect.value;
            const decade = decadeSelect.value;
            showLoading("Requesting suggestion...");
            hideError();
            chrome.runtime.sendMessage({
                action: "suggest_track",
                type: "criteria",
                criteria: { genre, mood, rhythm },
                trackType: trackType,
                language: language,
                vocalPreference: vocalPreference,
                decade: decade
            });
        }
    });

    suggestExampleButton.addEventListener('click', function () {
        if (suggestExampleButton.disabled) return;
        const queryText = exampleTextarea.value.trim();
        const queryType = exampleTypeSelect.value;
        const language = languageExampleSelect.value;
        const decade = decadeSelect.value;

        if (!queryText) {
            showSuggestionPlaceholder("Please enter a query.");
            displayError("Please enter a query text.");
            return;
        }
        showLoading("Requesting suggestion...");
        hideError();

        const messageType = queryType === 'direct' ? 'example_direct' : 'example_similar';

        chrome.runtime.sendMessage({
            action: "suggest_track",
            type: messageType,
            example: queryText,
            language: language,
            vocalPreference: 'any',
            decade: decade
        });
    });

    playTrackButton.addEventListener('click', function () {
        if (playTrackButton.disabled) return;
        if (suggestedTrack) {
            hideError();
            chrome.runtime.sendMessage({
                action: "play_track",
                track: suggestedTrack
            });
        } else {
            showSuggestionPlaceholder("No track selected.");
            displayError("Track is not suggested yet.");
        }
    });

    suggestSimilarTrackButton.addEventListener('click', function () {
        if (suggestSimilarTrackButton.disabled) return;
        if (suggestedTrack && suggestedTrack.name && suggestedTrack.artist) {
            if (isSpotifyOnlyMode) {
                // Spotify Only: use seed_tracks with the track ID
                if (suggestedTrack.id) {
                    showLoading("Finding similar tracks...");
                    hideError();
                    chrome.runtime.sendMessage({
                        action: "suggest_track_spotify_only",
                        seedTrackId: suggestedTrack.id,
                        criteria: {},
                        trackType: '',
                        vocalPreference: 'any'
                    });
                } else {
                    displayError("Cannot find similar: track has no Spotify ID.");
                }
            } else {
                const exampleText = `${suggestedTrack.name} ${suggestedTrack.artist}`;
                const language = languageExampleSelect.value;
                const decade = decadeSelect.value;
                showLoading("Finding similar tracks...");
                hideError();
                chrome.runtime.sendMessage({
                    action: "suggest_track",
                    type: "track_similar",
                    example: exampleText,
                    language: language,
                    vocalPreference: 'any',
                    decade: decade,
                });
            }
        } else {
            showSuggestionPlaceholder("No track selected.");
            displayError("You need to suggest a track first.");
        }
    });

    // --- UI State Functions ---

    function showLoading(message = "Loading...") {
        suggestionPlaceholder.style.display = 'none';
        trackDetailsDiv.style.display = 'none';
        errorDiv.style.display = 'none';

        loadingText.textContent = message;
        loadingContainer.style.display = 'flex';
        setAllControlsDisabled(true);
    }

    function hideLoading() {
        loadingContainer.style.display = 'none';
        loadingText.textContent = '';
    }

    function updateLoadingMessage(message) {
        if (loadingContainer.style.display !== 'none') {
            loadingText.textContent = message;
        }
    }

    function displaySuggestion(track) {
        hideLoading();
        hideError();
        suggestionPlaceholder.style.display = 'none';

        trackImage.src = track.albumArtUrl || 'icons/icon48.png';
        trackTitle.textContent = track.name || 'N/A';
        trackArtist.textContent = track.artist || 'N/A';
        trackDetailsDiv.style.display = 'flex';

        setAllControlsDisabled(false);
    }

    function showSuggestionPlaceholder(message = "Suggest a track!") {
        hideLoading();
        trackDetailsDiv.style.display = 'none';

        suggestionPlaceholder.textContent = message;
        suggestionPlaceholder.style.display = 'block';

        suggestedTrack = null;
        if (loadingContainer.style.display === 'none') {
            playTrackButton.disabled = true;
            suggestSimilarTrackButton.disabled = true;
        }
    }

    function displayError(message) {
        errorDiv.textContent = message;
        errorDiv.style.display = 'block';
    }

    function hideError() {
        errorDiv.style.display = 'none';
        errorDiv.textContent = '';
    }

    hideError();

});
