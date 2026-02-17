// Default settings if not configured by user
const DEFAULT_GEMINI_MODEL_PRIMARY = "gemini-2.5-flash";
const DEFAULT_GEMINI_MODEL_FALLBACK = "gemini-2.0-flash";

const SPOTIFY_AUTH_URL = "https://accounts.spotify.com/authorize";
const SPOTIFY_TOKEN_URL = "https://accounts.spotify.com/api/token";
const SPOTIFY_API_BASE_URL = "https://api.spotify.com/v1";

const GEMINI_API_URL_BASE = "https://generativelanguage.googleapis.com/v1beta/models/";

const GEMINI_PROMPT_CRITERIA_BASE = "Suggest 3 real existing song titles and artists that fit this description: a {rhythm} tempo {mood} {genre} song{trackTypeDescription}";
const GEMINI_PROMPT_EXAMPLE_BASE = "Suggest 3 real existing song titles and artists that are similar in style to \"{example}\"";
const GEMINI_PROMPT_DIRECT_BASE = "Suggest 3 real existing song titles and artists based on the following description: \"{description}\"";
const GEMINI_PROMPT_DECADE_SUFFIX = " from the {decade}s";
const GEMINI_PROMPT_LANGUAGE_SUFFIX = " with lyrics in {language}. Write {language} words in original script (e.g. Cyrillic for Russian, Kanji/Kana for Japanese)";
const GEMINI_PROMPT_VOCAL_SUFFIX = " with vocals";
const GEMINI_PROMPT_INSTRUMENTAL_SUFFIX = " that is instrumental (no vocals)";
const GEMINI_PROMPT_MAINSTREAM_SUFFIX = " that is generally popular and well-known";
const GEMINI_PROMPT_UNDERGROUND_SUFFIX = " that is lesser-known, from an independent or underground scene, or more obscure";
const GEMINI_PROMPT_EXCLUDE_INSTRUCTION = ". ENSURE the suggested songs are NOT any of the following: {excluded_list}";
const GEMINI_PROMPT_JSON_FORMAT_INSTRUCTION = `. Respond ONLY with a valid JSON array containing exactly 3 objects. Each object must strictly follow the format {"title": "Song Title", "artist": "Artist Name"}. Do not include any other text, comments, descriptions, or markdown formatting anywhere in the response, neither outside the array nor inside the individual JSON objects. Example of the required format: [{"title":"Song A","artist":"Artist X"},{"title":"Song B","artist":"Artist Y"},{"title":"Song C","artist":"Artist Z"}]`;

let spotifyAccessToken = null;
let spotifyRefreshToken = null;
let accessTokenExpiry = 0;
let isPremium = false;
let suggestionState = { lastCriteria: null, excludedSuggestions: [] };
const SUGGESTION_STORAGE_KEY = 'spotifyGeminiSuggestionState';
const SETTINGS_KEY = 'spotifyGeminiSettings';
const MAX_HISTORY_ITEMS = 50;
let isAuthFlowInProgress = false;

const sendMessageSafely = (message) => {
    try {
        if (chrome.runtime && chrome.runtime.sendMessage) {
            chrome.runtime.sendMessage(message);
        } else {
            console.log("chrome.runtime.sendMessage not available. Message not sent:", message.action);
        }
    } catch (e) {
        if (e.message && e.message.includes("Receiving end does not exist")) {
            console.log("Popup closed before message could be sent:", message.action);
        } else {
            console.error("Error sending message:", e, "Message:", message);
        }
    }
};

async function fetchUserProfile(token) {
    const profileUrl = `${SPOTIFY_API_BASE_URL}/me`;
    try {
        const response = await fetch(profileUrl, {
            headers: { 'Authorization': 'Bearer ' + token }
        });
        if (!response.ok) {
            const errorBody = await response.text();
            console.error("Failed to fetch user profile:", response.status, errorBody);
            isPremium = false;
            await chrome.storage.local.set({ isPremium: isPremium });
            return;
        }
        const profile = await response.json();
        isPremium = profile.product === 'premium';
        console.log("Fetched user profile. Product:", profile.product, "Is Premium:", isPremium);
        await chrome.storage.local.set({ isPremium: isPremium });
    } catch (error) {
        console.error("Error fetching user profile:", error);
        isPremium = false;
        await chrome.storage.local.set({ isPremium: isPremium });
    }
}

async function getExtensionSettings() {
    return new Promise((resolve) => {
        chrome.storage.local.get(SETTINGS_KEY, (result) => {
            const settings = result[SETTINGS_KEY] || {};
            resolve({
                apiKey: settings.apiKey,
                spotifyClientId: settings.spotifyClientId,
                spotifyClientSecret: settings.spotifyClientSecret,
                primaryModel: settings.primaryModel || DEFAULT_GEMINI_MODEL_PRIMARY,
                fallbackModel: settings.fallbackModel || DEFAULT_GEMINI_MODEL_FALLBACK
            });
        });
    });
}

async function getGeminiSuggestion(prompt, useFallback = false) {
    const settings = await getExtensionSettings();

    if (!settings.apiKey) {
        throw new Error("Gemini API Key is missing. Please configure it in settings.");
    }

    const modelToUse = useFallback ? settings.fallbackModel : settings.primaryModel;
    const apiUrl = `${GEMINI_API_URL_BASE}${modelToUse}:generateContent?key=${settings.apiKey}`;

    // Gemini 3 models perform better without explicit temperature/topP/topK
    const isGemini3 = modelToUse.includes("gemini-3");

    const generationConfig = {
        response_mime_type: "application/json",
    };

    if (!isGemini3) {
        generationConfig.temperature = 0.7;
        generationConfig.topP = 0.9;
    }

    console.log(`Sending prompt to Gemini using model: ${modelToUse} (Gemini 3: ${isGemini3})`);
    try {
        const response = await fetch(apiUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                contents: [{ parts: [{ text: prompt }] }],
                generationConfig: generationConfig
            })
        });
        if (!response.ok) {
            const errorBody = await response.text();
            console.error(`Gemini API error (${modelToUse}):`, response.status, errorBody);
            if (!useFallback && (response.status >= 500 || response.status === 429 || response.status === 404)) {
                console.warn(`Primary Gemini model (${modelToUse}) failed. Attempting with fallback model (${settings.fallbackModel})...`);
                sendMessageSafely({ action: "loading_update", message: "AI unavailable, trying fallback model..." });
                return getGeminiSuggestion(prompt, true);
            } else {
                throw new Error(`Gemini API error (${modelToUse}): ${response.status} - ${errorBody}`);
            }
        }
        const data = await response.json();
        if (data.candidates && data.candidates[0]?.content?.parts?.[0]?.text) {
            let text = data.candidates[0].content.parts[0].text.trim();
            if (text.startsWith('```json')) { text = text.substring(7, text.lastIndexOf('```')).trim(); }
            else if (text.startsWith('```')) { text = text.substring(3, text.lastIndexOf('```')).trim(); }
            const objectRegex = /{\s*"title"\s*:\s*"((?:\\.|[^"\\])*)"\s*,\s*"artist"\s*:\s*"((?:\\.|[^"\\])*)"[\s\S]*?}/g;
            const suggestions = [];
            let match;
            while ((match = objectRegex.exec(text)) !== null) {
                const title = (match[1] ?? '').trim();
                const artist = (match[2] ?? '').trim();
                if (title !== '' && artist !== '') suggestions.push({ title: title, artist: artist });
            }
            if (suggestions.length > 0) return suggestions;
            try {
                const parsedJson = JSON.parse(text);
                if (Array.isArray(parsedJson) && parsedJson.every(s => s.title && s.artist)) return parsedJson;
            } catch (jsonError) { /* Ignore if not JSON */ }
            console.warn(`Robust parse/JSON parse failed for Gemini response from ${modelToUse}:`, text);
            return null;
        }
        console.warn(`Gemini response format unexpected from ${modelToUse}:`, data);
        return null;
    } catch (error) {
        console.error(`Error in getGeminiSuggestion (${modelToUse}):`, error);
        if (!useFallback) {
            if (settings.primaryModel !== settings.fallbackModel) {
                console.warn(`Error with primary Gemini model. Retrying with fallback...`);
                sendMessageSafely({ action: "loading_update", message: "AI unavailable, trying fallback model..." });
                return getGeminiSuggestion(prompt, true);
            }
        }
        throw error;
    }
}

async function loadState() {
    return new Promise(async (resolve) => {
        try {
            const storedTokens = await chrome.storage.local.get(['spotifyAccessToken', 'spotifyRefreshToken', 'accessTokenExpiry', 'isPremium']);
            spotifyAccessToken = storedTokens.spotifyAccessToken || null;
            spotifyRefreshToken = storedTokens.spotifyRefreshToken || null;
            accessTokenExpiry = storedTokens.accessTokenExpiry || 0;
            isPremium = storedTokens.isPremium || false;

            const storedSuggestionState = await chrome.storage.local.get(SUGGESTION_STORAGE_KEY);
            suggestionState = storedSuggestionState[SUGGESTION_STORAGE_KEY] || { lastCriteria: null, excludedSuggestions: [] };

            if (!Array.isArray(suggestionState.excludedSuggestions)) {
                suggestionState.excludedSuggestions = [];
            } else {
                suggestionState.excludedSuggestions = suggestionState.excludedSuggestions.map(item => ({
                    title: item.title || 'Unknown Title',
                    artist: item.artist || 'Unknown Artist',
                    id: item.id || null,
                    uri: item.uri || null
                }));
                if (suggestionState.excludedSuggestions.length > MAX_HISTORY_ITEMS) {
                    suggestionState.excludedSuggestions = suggestionState.excludedSuggestions.slice(suggestionState.excludedSuggestions.length - MAX_HISTORY_ITEMS);
                }
            }
            console.log("State loaded successfully.");
        } catch (error) {
            console.error("Error loading state from storage:", error);
            spotifyAccessToken = null;
            spotifyRefreshToken = null;
            accessTokenExpiry = 0;
            isPremium = false;
            suggestionState = { lastCriteria: null, excludedSuggestions: [] };
        } finally {
            resolve();
        }
    });
}

async function saveSuggestionState() {
    if (suggestionState.excludedSuggestions.length > MAX_HISTORY_ITEMS) {
        suggestionState.excludedSuggestions = suggestionState.excludedSuggestions.slice(suggestionState.excludedSuggestions.length - MAX_HISTORY_ITEMS);
    }
    try {
        await chrome.storage.local.set({ [SUGGESTION_STORAGE_KEY]: suggestionState });
    } catch (e) {
        console.error("Error saving suggestion state:", e);
    }
}

async function clearSpotifyTokens() {
    spotifyAccessToken = null;
    spotifyRefreshToken = null;
    accessTokenExpiry = 0;
    isPremium = false;
    try {
        await chrome.storage.local.remove(['spotifyAccessToken', 'spotifyRefreshToken', 'accessTokenExpiry', 'isPremium']);
    } catch (e) {
        console.error("Error clearing Spotify tokens:", e);
    }
}

function areCriteriaEqual(criteria1, criteria2) {
    if (!criteria1 || !criteria2) return false;
    if (criteria1.type !== criteria2.type ||
        criteria1.trackType !== criteria2.trackType ||
        criteria1.decade !== criteria2.decade) {
        return false;
    }
    if (criteria1.type === 'spotify_only') {
        return criteria1.genre === criteria2.genre &&
            criteria1.vocalPreference === criteria2.vocalPreference;
    }
    if (criteria1.type === 'criteria') {
        if (criteria1.language !== criteria2.language) return false;
        if (criteria1.vocalPreference !== criteria2.vocalPreference) return false;
        const c1 = criteria1.criteria || {};
        const c2 = criteria2.criteria || {};
        return c1.genre === c2.genre && c1.mood === c2.mood && c1.rhythm === c2.rhythm;
    } else if (criteria1.type === 'example_similar' || criteria1.type === 'example_direct' || criteria1.type === 'track_similar') {
        return criteria1.example === criteria2.example;
    }
    return false;
}

function isTrackExcluded(track) {
    if (!track) return false;
    const normalizedTitle = track.name ? track.name.toLowerCase().trim() : '';
    const normalizedArtist = track.artist ? track.artist.toLowerCase().trim() : '';
    const trackId = track.id;
    const trackUri = track.uri;
    if (!normalizedTitle || !normalizedArtist) return false;
    return suggestionState.excludedSuggestions.some(item => {
        if (item.id && trackId && item.id === trackId) return true;
        if (item.uri && trackUri && item.uri === trackUri) return true;
        const itemNormalizedTitle = item.title ? item.title.toLowerCase().trim() : '';
        const itemNormalizedArtist = item.artist ? item.artist.toLowerCase().trim() : '';
        return itemNormalizedTitle && itemNormalizedArtist &&
            itemNormalizedTitle === normalizedTitle &&
            itemNormalizedArtist === normalizedArtist;
    });
}

async function exchangeCodeForTokens(code, redirectUri, clientId, clientSecret) {
    console.log("Exchanging authorization code for tokens...");
    const params = new URLSearchParams();
    params.append('grant_type', 'authorization_code');
    params.append('code', code);
    params.append('redirect_uri', redirectUri);
    const base64Credentials = btoa(`${clientId}:${clientSecret}`);
    try {
        const response = await fetch(SPOTIFY_TOKEN_URL, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                'Authorization': 'Basic ' + base64Credentials
            },
            body: params.toString()
        });
        if (!response.ok) {
            const errorBody = await response.text();
            throw new Error(`Failed to get Spotify tokens: ${response.status}. ${errorBody}`);
        }
        const data = await response.json();
        spotifyAccessToken = data.access_token;
        spotifyRefreshToken = data.refresh_token;
        accessTokenExpiry = Date.now() + (data.expires_in * 1000);
        sendMessageSafely({ action: "loading_update", message: "Fetching user profile..." });
        await fetchUserProfile(spotifyAccessToken);
        await chrome.storage.local.set({
            spotifyAccessToken: spotifyAccessToken,
            spotifyRefreshToken: spotifyRefreshToken,
            accessTokenExpiry: accessTokenExpiry,
            isPremium: isPremium
        });
    } catch (error) {
        console.error("Error exchanging code for tokens:", error);
        throw error;
    }
}

async function initiateAndAwaitSpotifyAuth() {
    if (isAuthFlowInProgress) {
        const msg = "Spotify authorization is already in progress.";
        sendMessageSafely({ action: "loading_update", message: "Spotify authorization is already in progress..." });
        return Promise.reject(new Error(msg));
    }

    // Get credentials first
    const settings = await getExtensionSettings();
    if (!settings.spotifyClientId || !settings.spotifyClientSecret) {
        const msg = "Spotify credentials missing. Please configure Client ID and Secret in settings.";
        sendMessageSafely({ action: "suggestion_error", message: msg });
        return Promise.reject(new Error(msg));
    }

    isAuthFlowInProgress = true;
    console.log("--- initiateAndAwaitSpotifyAuth: Starting full OAuth flow ---");

    return new Promise((resolve, reject) => {
        try {
            const redirectUri = chrome.identity.getRedirectURL("spotify-callback");
            const scopes = ["user-read-private", "user-read-email", "user-modify-playback-state", "user-read-playback-state", "user-read-recently-played"];
            const authUrl = `${SPOTIFY_AUTH_URL}?client_id=${settings.spotifyClientId}&response_type=code&redirect_uri=${encodeURIComponent(redirectUri)}&scope=${encodeURIComponent(scopes.join(' '))}`;
            sendMessageSafely({ action: "loading_update", message: "Spotify authorization required..." });

            chrome.identity.launchWebAuthFlow({ url: authUrl, interactive: true }, async (responseUrl) => {
                try {
                    if (chrome.runtime.lastError || !responseUrl) {
                        const errorMsg = chrome.runtime.lastError?.message || "No response URL from launchWebAuthFlow.";
                        const userCancelled = errorMsg.includes("window closed by user") || errorMsg.includes("user canceled") || errorMsg.includes("cancelled by the user");
                        const finalMsg = userCancelled ? "Spotify authorization cancelled by user." : `Spotify authorization error: ${errorMsg}`;
                        reject(new Error(finalMsg));
                        return;
                    }
                    const url = new URL(responseUrl);
                    const urlParams = new URLSearchParams(url.search);
                    const code = urlParams.get('code');
                    const error = urlParams.get('error');

                    if (code) {
                        sendMessageSafely({ action: "loading_update", message: "Exchanging code for tokens..." });
                        await exchangeCodeForTokens(code, redirectUri, settings.spotifyClientId, settings.spotifyClientSecret);
                        if (spotifyAccessToken) {
                            sendMessageSafely({ action: "loading_update", message: "Spotify authorization successful!" });
                            resolve(spotifyAccessToken);
                        } else {
                            reject(new Error("Failed to get Spotify access token after code exchange."));
                        }
                    } else if (error) {
                        const errorMessage = error === 'access_denied' ? "Access to Spotify denied." : `Spotify error: ${error}`;
                        reject(new Error(`Spotify authorization failed: ${errorMessage}`));
                    } else {
                        reject(new Error("Invalid authorization URL from Spotify (no code or error)."));
                    }
                } catch (processingError) {
                    reject(new Error(`Error processing Spotify response: ${processingError.message || processingError}`));
                } finally {
                    isAuthFlowInProgress = false;
                }
            });
        } catch (setupError) {
            reject(new Error(`Failed to start Spotify authorization flow: ${setupError.message || setupError}`));
            isAuthFlowInProgress = false;
        }
    })
}

async function ensureSpotifyAccessTokenIsValid() {
    const now = Date.now();
    if (spotifyAccessToken && accessTokenExpiry > now + 60000) {
        if (typeof isPremium !== 'boolean') {
            fetchUserProfile(spotifyAccessToken).catch(e => console.warn("Non-critical error fetching profile:", e));
        }
        return spotifyAccessToken;
    }
    if (spotifyRefreshToken) {
        const settings = await getExtensionSettings();
        if (!settings.spotifyClientId || !settings.spotifyClientSecret) {
            await clearSpotifyTokens();
            return await initiateAndAwaitSpotifyAuth();
        }

        console.log("Attempting to refresh Spotify access token...");
        const params = new URLSearchParams();
        params.append('grant_type', 'refresh_token');
        params.append('refresh_token', spotifyRefreshToken);
        const base64Credentials = btoa(`${settings.spotifyClientId}:${settings.spotifyClientSecret}`);
        try {
            const response = await fetch(SPOTIFY_TOKEN_URL, {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Authorization': 'Basic ' + base64Credentials },
                body: params.toString()
            });
            if (!response.ok) {
                await clearSpotifyTokens();
                sendMessageSafely({ action: "loading_update", message: "Refreshing Spotify session..." });
                return await initiateAndAwaitSpotifyAuth();
            }
            const data = await response.json();
            spotifyAccessToken = data.access_token;
            spotifyRefreshToken = data.refresh_token || spotifyRefreshToken;
            accessTokenExpiry = now + (data.expires_in * 1000);
            await fetchUserProfile(spotifyAccessToken);
            await chrome.storage.local.set({ spotifyAccessToken, spotifyRefreshToken, accessTokenExpiry, isPremium });
            return spotifyAccessToken;
        } catch (error) {
            await clearSpotifyTokens();
            sendMessageSafely({ action: "loading_update", message: "Error refreshing Spotify session..." });
            return await initiateAndAwaitSpotifyAuth();
        }
    }
    await clearSpotifyTokens();
    return await initiateAndAwaitSpotifyAuth();
}

function levenshteinDistance(a, b) {
    if (a.length === 0) return b.length;
    if (b.length === 0) return a.length;
    const matrix = [];
    for (let i = 0; i <= b.length; i++) { matrix[i] = [i]; }
    for (let j = 0; j <= a.length; j++) { matrix[0][j] = j; }
    for (let i = 1; i <= b.length; i++) {
        for (let j = 1; j <= a.length; j++) {
            const cost = (b.charAt(i - 1) === a.charAt(j - 1)) ? 0 : 1;
            matrix[i][j] = Math.min(matrix[i - 1][j] + 1, matrix[i][j - 1] + 1, matrix[i - 1][j - 1] + cost);
        }
    }
    return matrix[b.length][a.length];
}

async function RelaxedSearchSpotifyTrack(title, artist, token) {
    let queryTerms = [];
    if (artist && typeof artist === 'string' && artist.trim()) queryTerms.push(artist.trim());
    if (title && typeof title === 'string' && title.trim()) queryTerms.push(title.trim());
    let spotifyQuery = queryTerms.join(' ');
    if (!spotifyQuery) return null;
    const searchUrl = `${SPOTIFY_API_BASE_URL}/search?q=${encodeURIComponent(spotifyQuery)}&type=track&limit=10`;
    try {
        const response = await fetch(searchUrl, { headers: { 'Authorization': 'Bearer ' + token } });
        if (!response.ok) {
            if (response.status === 401) throw new Error("Spotify authorization error (401). Please try again.");
            throw new Error(`Spotify Search API error (relaxed): ${response.status}`);
        }
        const data = await response.json();
        if (data.tracks && data.tracks.items && data.tracks.items.length > 0) {
            const lowerSuggestedTitle = (title || '').toLowerCase().trim();
            const lowerSuggestedArtist = (artist || '').toLowerCase().trim();
            let bestMatch = null;
            let lowestCombinedDistance = Infinity;
            const TITLE_DISTANCE_THRESHOLD_RATIO = 0.40, ARTIST_DISTANCE_THRESHOLD_RATIO = 0.40;
            const MIN_ABSOLUTE_THRESHOLD = 2, SHORT_STRING_LENGTH = 10, SHORT_STRING_THRESHOLD_RATIO_BOOST = 0.15;
            for (const item of data.tracks.items) {
                const itemTitle = (item.name || '').toLowerCase().trim();
                const itemArtists = (item.artists || []).map(a => (a.name || '').toLowerCase().trim());
                if (!itemTitle) continue;
                let currentTitleRatio = TITLE_DISTANCE_THRESHOLD_RATIO;
                if (Math.max(lowerSuggestedTitle.length, itemTitle.length) < SHORT_STRING_LENGTH && lowerSuggestedTitle.length > 0 && itemTitle.length > 0) currentTitleRatio += SHORT_STRING_THRESHOLD_RATIO_BOOST;
                const titleThreshold = Math.max(MIN_ABSOLUTE_THRESHOLD, Math.floor(Math.max(lowerSuggestedTitle.length, itemTitle.length) * Math.min(currentTitleRatio, 0.95)));
                const titleDistance = levenshteinDistance(lowerSuggestedTitle, itemTitle);
                let bestArtistDistance = Infinity, matchedSpotifyArtist = '', bestArtistLengthForThreshold = lowerSuggestedArtist.length;
                if (itemArtists.length > 0) {
                    for (const spotifyArtist of itemArtists) {
                        if (!spotifyArtist) continue;
                        const artistDistance = levenshteinDistance(lowerSuggestedArtist, spotifyArtist);
                        if (artistDistance < bestArtistDistance) { bestArtistDistance = artistDistance; matchedSpotifyArtist = spotifyArtist; bestArtistLengthForThreshold = Math.max(lowerSuggestedArtist.length, spotifyArtist.length); }
                    }
                } else if (lowerSuggestedArtist === '') bestArtistDistance = 0;
                let currentArtistRatio = ARTIST_DISTANCE_THRESHOLD_RATIO;
                if (bestArtistLengthForThreshold < SHORT_STRING_LENGTH && lowerSuggestedArtist.length > 0 && matchedSpotifyArtist.length > 0) currentArtistRatio += SHORT_STRING_THRESHOLD_RATIO_BOOST;
                const artistThreshold = Math.max(MIN_ABSOLUTE_THRESHOLD, Math.floor(bestArtistLengthForThreshold * Math.min(currentArtistRatio, 0.95)));
                const isTitleMatch = titleDistance <= titleThreshold;
                const isArtistMatch = bestArtistDistance <= artistThreshold;
                if (isTitleMatch && isArtistMatch) {
                    const relTitleDist = Math.max(lowerSuggestedTitle.length, itemTitle.length, 1) > 0 ? titleDistance / Math.max(lowerSuggestedTitle.length, itemTitle.length, 1) : 1;
                    const relArtistDist = Math.max(lowerSuggestedArtist.length, matchedSpotifyArtist.length, 1) > 0 ? bestArtistDistance / Math.max(lowerSuggestedArtist.length, matchedSpotifyArtist.length, 1) : 1;
                    const combinedDistance = relTitleDist + relArtistDist;
                    if (combinedDistance < lowestCombinedDistance) { lowestCombinedDistance = combinedDistance; bestMatch = item; }
                }
            }
            if (bestMatch) return { id: bestMatch.id, uri: bestMatch.uri, name: bestMatch.name, artist: bestMatch.artists.map(a => a.name).join(', '), albumArtUrl: bestMatch.album.images.length > 0 ? bestMatch.album.images[0].url : null, external_urls: bestMatch.external_urls };
        }
        return null;
    } catch (error) {
        console.error("Error in RelaxedSearchSpotifyTrack:", error); throw error;
    }
}

async function searchSpotifyTrack(title, artist, token) {
    let spotifyQueryParts = [];
    if (title && typeof title === 'string' && title.trim()) spotifyQueryParts.push(`track:"${title.trim().replace(/"/g, '\\"')}"`);
    if (artist && typeof artist === 'string' && artist.trim()) spotifyQueryParts.push(`artist:"${artist.trim().replace(/"/g, '\\"')}"`);
    let spotifyQuery = spotifyQueryParts.join(' ');
    if (!spotifyQuery) return null;
    const searchUrl = `${SPOTIFY_API_BASE_URL}/search?q=${encodeURIComponent(spotifyQuery)}&type=track&limit=3`;
    try {
        const response = await fetch(searchUrl, { headers: { 'Authorization': 'Bearer ' + token } });
        if (!response.ok) {
            if (response.status === 401) throw new Error("Spotify authorization error (401). Please try again.");
            throw new Error(`Spotify Search API error (strict): ${response.status}`);
        }
        const data = await response.json();
        if (data.tracks && data.tracks.items && data.tracks.items.length > 0) {
            let bestMatch = data.tracks.items[0];
            return { id: bestMatch.id, uri: bestMatch.uri, name: bestMatch.name, artist: bestMatch.artists.map(a => a.name).join(', '), albumArtUrl: bestMatch.album.images.length > 0 ? bestMatch.album.images[0].url : null, external_urls: bestMatch.external_urls };
        }
        return null;
    } catch (error) {
        console.error("Error in searchSpotifyTrack:", error); throw error;
    }
}

async function getSpotifyTrackDetails(trackId, token) {
    const trackUrl = `${SPOTIFY_API_BASE_URL}/tracks/${trackId}`;
    try {
        const response = await fetch(trackUrl, { headers: { 'Authorization': 'Bearer ' + token } });
        if (!response.ok) {
            if (response.status === 401) throw new Error("Spotify authorization error (401). Please try again.");
            throw new Error(`Spotify Get Track API error: ${response.status}`);
        }
        const track = await response.json();
        if (track && track.id && track.uri && track.name && track.artists && track.album) {
            return { id: track.id, uri: track.uri, name: track.name, artist: track.artists.map(a => a.name).join(', '), albumArtUrl: track.album.images.length > 0 ? track.album.images[0].url : null, external_urls: track.external_urls };
        }
        return null;
    } catch (error) {
        console.error("Error in getSpotifyTrackDetails:", error); throw error;
    }
}

function performInPageSearch(query) {
    const selectors = ['input[data-testid="search-input"]', 'input[aria-label*="Search"]', 'header input[placeholder*="Search"]', 'input[placeholder*="Search"]'];
    let input = selectors.reduce((found, sel) => found || document.querySelector(sel), null);
    if (!input) {
        const navLink = document.querySelector('a[href="/search"]');
        if (navLink) {
            navLink.click();
            return new Promise(resolve => setTimeout(() => {
                input = selectors.reduce((f, s) => f || document.querySelector(s), null);
                if (!input) { resolve(false); return; }
                input.value = query;
                input.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
                input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
                resolve(true);
            }, 500));
        }
        return false;
    }
    try {
        input.value = query;
        input.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
        return true;
    } catch (e) { return false; }
}

async function playSpotifyTrack(track, isPremiumUser, token) {
    if (isPremiumUser) {
        if (!track.uri) throw new Error("Cannot play track: Spotify URI missing.");
        const playUrl = `${SPOTIFY_API_BASE_URL}/me/player/play`;
        try {
            const response = await fetch(playUrl, {
                method: 'PUT', headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' },
                body: JSON.stringify({ uris: [track.uri] })
            });
            if (response.status === 204 || response.status === 202) return true;
            const errorBody = await response.text();
            let msg = `Spotify playback error (${response.status}).`;
            if (response.status === 401) msg = "Spotify authorization error (401). Please try again.";
            else if (response.status === 403) msg += " Access denied (403).";
            else if (response.status === 404) msg += " Device not found (404).";
            try { const errJson = JSON.parse(errorBody); if (errJson.error?.message) msg += ` (${errJson.error.message})`; } catch (e) { }
            throw new Error(msg);
        } catch (error) { throw error; }
    } else {
        const searchQuery = `${track.artist} - ${track.name}`;
        try {
            const tabs = await chrome.tabs.query({ url: "https://open.spotify.com/*" });
            let spotifyTab = tabs.length > 0 ? tabs[0] : null;
            if (spotifyTab) {
                await chrome.tabs.update(spotifyTab.id, { active: true });
                if (spotifyTab.windowId) try { await chrome.windows.update(spotifyTab.windowId, { focused: true }); } catch (werr) { }
            } else {
                await chrome.tabs.create({ url: `https://open.spotify.com/search/${encodeURIComponent(searchQuery)}`, active: true });
                return true;
            }
            const results = await chrome.scripting.executeScript({ target: { tabId: spotifyTab.id }, func: performInPageSearch, args: [searchQuery] });
            if (chrome.runtime.lastError || (results && results[0] && results[0].result === false)) {
                throw new Error("Failed to perform in-page search on Spotify.");
            }
            return true;
        } catch (error) { throw error; }
    }
}

// --- Spotify Only Mode: Search API-based ---
// The /recommendations endpoint was deprecated by Spotify in Nov 2024.
// This implementation uses the Search API (/search) which remains fully available.
// Supported Search filters: genre:, year:, artist:, track:, tag:hipster, tag:new

const DECADE_YEAR_RANGES = {
    '1960': '1960-1969', '1970': '1970-1979', '1980': '1980-1989',
    '1990': '1990-1999', '2000': '2000-2009', '2010': '2010-2019',
    '2020': '2020-2029'
};

// Mood keywords to enrich search queries (approximate, text-based matching)
const MOOD_SEARCH_KEYWORDS = {
    'happy': ['happy', 'joy', 'sunshine', 'feel good'],
    'sad': ['sad', 'heartbreak', 'lonely', 'tears'],
    'energetic': ['energy', 'power', 'fire', 'hype'],
    'calm': ['calm', 'peaceful', 'serene', 'gentle'],
    'romantic': ['love', 'romance', 'heart', 'tender'],
    'melancholy': ['melancholy', 'sorrow', 'bittersweet', 'grey'],
    'upbeat': ['upbeat', 'party', 'fun', 'groove'],
    'chilled': ['chill', 'lounge', 'mellow', 'ease'],
    'dark': ['dark', 'shadow', 'night', 'eerie'],
    'epic': ['epic', 'glory', 'triumph', 'battle'],
    'nostalgic': ['nostalgia', 'memories', 'retro', 'vintage'],
    'aggressive': ['rage', 'fury', 'brutal', 'war']
};

// Genre display name → Spotify genre filter value
const GENRE_SEARCH_MAP = {
    'pop': 'pop', 'indie-pop': 'indie pop', 'synth-pop': 'synth-pop', 'k-pop': 'k-pop', 'j-pop': 'j-pop',
    'rock': 'rock', 'alternative-rock': 'alternative rock', 'hard-rock': 'hard rock', 'punk-rock': 'punk rock',
    'hardcore': 'hardcore', 'psychedelic-rock': 'psychedelic rock', 'grunge': 'grunge', 'emo': 'emo',
    'heavy-metal': 'heavy metal', 'death-metal': 'death metal', 'black-metal': 'black metal', 'metalcore': 'metalcore',
    'electro': 'electro', 'dance': 'dance', 'house': 'house', 'techno': 'techno', 'trance': 'trance',
    'dubstep': 'dubstep', 'drum-and-bass': 'drum and bass', 'ambient': 'ambient', 'trip-hop': 'trip-hop', 'idm': 'idm',
    'hip-hop': 'hip hop', 'r-n-b': 'r&b',
    'jazz': 'jazz', 'blues': 'blues', 'funk': 'funk', 'soul': 'soul',
    'folk': 'folk', 'country': 'country', 'acoustic': 'acoustic', 'singer-songwriter': 'singer-songwriter',
    'reggae': 'reggae', 'ska': 'ska', 'dancehall': 'dancehall', 'dub': 'dub',
    'latin': 'latin', 'afrobeat': 'afrobeat', 'world-music': 'world music',
    'classical': 'classical', 'soundtracks': 'soundtrack', 'anime': 'anime',
    'video-game-music': 'video game music', 'opera': 'opera',
    'new-age': 'new age', 'industrial': 'industrial', 'goth': 'goth', 'children': 'children'
};

async function spotifySearchTracks(query, token, limit = 50, offset = 0) {
    const url = `${SPOTIFY_API_BASE_URL}/search?q=${encodeURIComponent(query)}&type=track&limit=${limit}&offset=${offset}`;
    console.log("Spotify Search URL:", url);

    const response = await fetch(url, {
        headers: { 'Authorization': 'Bearer ' + token }
    });
    if (!response.ok) {
        const errorBody = await response.text();
        console.error("Spotify Search API error:", response.status, errorBody);
        if (response.status === 401) throw new Error("Spotify authorization error (401). Please try again.");
        throw new Error(`Spotify Search API error: ${response.status}`);
    }
    const data = await response.json();
    return data.tracks?.items || [];
}

async function handleSpotifyOnlySuggestion(request) {
    const token = await ensureSpotifyAccessTokenIsValid();

    // Build current criteria object for comparison
    const isFromSimilar = !!request.seedTrackId;
    if (!isFromSimilar) {
        const currentCriteria = {
            type: 'spotify_only',
            genre: request.criteria?.genre || '',
            decade: request.decade || '',
            trackType: request.trackType || '',
            vocalPreference: request.vocalPreference || 'any'
        };
        if (!areCriteriaEqual(currentCriteria, suggestionState.lastCriteria)) {
            console.log("Spotify Only: Criteria changed, clearing exclusion list.");
            suggestionState.excludedSuggestions = [];
        }
        suggestionState.lastCriteria = currentCriteria;
        await saveSuggestionState();
    }

    let tracks = [];
    const queryParts = [];

    if (request.seedTrackId) {
        // "Similar" mode: get the seed track's primary artist, then search for more tracks by them
        sendMessageSafely({ action: "loading_update", message: "Finding seed track info..." });
        const seedUrl = `${SPOTIFY_API_BASE_URL}/tracks/${request.seedTrackId}`;
        const seedResp = await fetch(seedUrl, { headers: { 'Authorization': 'Bearer ' + token } });
        if (seedResp.ok) {
            const seedData = await seedResp.json();
            const artistName = seedData.artists?.[0]?.name;
            if (artistName) {
                // Search for tracks by the same artist's genre, not just the same artist
                const artistId = seedData.artists[0].id;
                // Get artist details for genres
                const artistUrl = `${SPOTIFY_API_BASE_URL}/artists/${artistId}`;
                const artistResp = await fetch(artistUrl, { headers: { 'Authorization': 'Bearer ' + token } });
                if (artistResp.ok) {
                    const artistData = await artistResp.json();
                    const genres = artistData.genres || [];
                    if (genres.length > 0) {
                        // Pick a random genre from the artist's genres and search for it
                        const randomGenre = genres[Math.floor(Math.random() * genres.length)];
                        queryParts.push(`genre:"${randomGenre}"`);
                    } else {
                        // Fallback: search by artist name
                        queryParts.push(`artist:"${artistName}"`);
                    }
                } else {
                    queryParts.push(`artist:"${artistName}"`);
                }
            }
        }
    } else {
        // Criteria-based search
        // NOTE: Only genre: and year: are used as search filters.
        // Mood and Rhythm CANNOT be reliably filtered via text search (AND logic makes queries too narrow).
        // They are effectively ignored in Spotify Only mode.
        const genre = request.criteria?.genre;
        if (genre) {
            const genreLabel = GENRE_SEARCH_MAP[genre] || genre.replace(/-/g, ' ');
            queryParts.push(`genre:"${genreLabel}"`);
        }

        // Decade → year: filter (SUPPORTED by Search API!)
        const decade = request.decade;
        if (decade && DECADE_YEAR_RANGES[decade]) {
            queryParts.push(`year:${DECADE_YEAR_RANGES[decade]}`);
        }

        // Vocal/Instrumental — "instrumental" as keyword works reasonably
        if (request.vocalPreference === 'instrumental') {
            queryParts.push('instrumental');
        }
    }

    // If nothing was specified, use a broad genre keyword
    if (queryParts.length === 0) {
        const fallbackGenres = ['pop', 'rock', 'electronic', 'hip hop', 'jazz', 'indie', 'r&b', 'metal', 'folk', 'classical'];
        queryParts.push(`genre:"${fallbackGenres[Math.floor(Math.random() * fallbackGenres.length)]}"`);
    }

    const searchQuery = queryParts.join(' ');

    // Use random offset for variety in results
    const offset = Math.floor(Math.random() * 200);

    sendMessageSafely({ action: "loading_update", message: "Searching Spotify catalog..." });

    tracks = await spotifySearchTracks(searchQuery, token, 50, offset);

    // Fallback chain: if no results, progressively simplify
    if ((!tracks || tracks.length === 0) && offset > 0) {
        console.log("No results at offset", offset, ", retrying with offset 0...");
        tracks = await spotifySearchTracks(searchQuery, token, 50, 0);
    }

    if (!tracks || tracks.length === 0) {
        // Try genre only (without year/instrumental filters)
        const genrePart = queryParts.find(p => p.startsWith('genre:'));
        if (genrePart && queryParts.length > 1) {
            console.log("Retrying with genre only:", genrePart);
            tracks = await spotifySearchTracks(genrePart, token, 50, 0);
        }
    }

    if (!tracks || tracks.length === 0) {
        sendMessageSafely({ action: "suggestion_error", message: "No tracks found for these criteria. Try a different genre or decade." });
        return;
    }

    // Post-filtering: exclude history
    let filteredTracks = tracks.filter(track => {
        if (!track || !track.id) return false;
        return !isTrackExcluded({
            name: track.name,
            artist: track.artists?.map(a => a.name).join(', ') || '',
            id: track.id,
            uri: track.uri
        });
    });

    if (filteredTracks.length === 0) {
        sendMessageSafely({ action: "suggestion_error", message: "All found tracks have been shown before. Try clearing history or different criteria." });
        return;
    }

    // Soft popularity preference (sort, don't hard-filter)
    if (request.trackType === 'mainstream') {
        // Sort by popularity descending, pick from top half
        filteredTracks.sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
        const topHalf = filteredTracks.slice(0, Math.max(Math.ceil(filteredTracks.length / 2), 5));
        filteredTracks = topHalf;
    } else if (request.trackType === 'underground') {
        // Sort by popularity ascending, pick from bottom half
        filteredTracks.sort((a, b) => (a.popularity || 0) - (b.popularity || 0));
        const bottomHalf = filteredTracks.slice(0, Math.max(Math.ceil(filteredTracks.length / 2), 5));
        filteredTracks = bottomHalf;
    }

    // Pick random track
    const randomIndex = Math.floor(Math.random() * filteredTracks.length);
    const picked = filteredTracks[randomIndex];

    const foundTrack = {
        id: picked.id,
        uri: picked.uri,
        name: picked.name,
        artist: picked.artists.map(a => a.name).join(', '),
        albumArtUrl: picked.album?.images?.length > 0 ? picked.album.images[0].url : null,
        external_urls: picked.external_urls
    };

    // Add to history
    suggestionState.excludedSuggestions.push({
        title: foundTrack.name,
        artist: foundTrack.artist,
        id: foundTrack.id,
        uri: foundTrack.uri
    });
    await saveSuggestionState();

    sendMessageSafely({
        action: "suggestion_result",
        track: foundTrack,
        history: suggestionState.excludedSuggestions
    });
}

// Message listener
let stateLoadedPromise = loadState();

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    (async () => {
        try {
            await stateLoadedPromise;

            if (request.action === "get_history") {
                sendMessageSafely({ action: "update_history", history: suggestionState.excludedSuggestions });
            } else if (request.action === "clear_history") {
                suggestionState.excludedSuggestions = [];
                suggestionState.lastCriteria = null;
                await saveSuggestionState();
                sendMessageSafely({ action: "update_history", history: suggestionState.excludedSuggestions });
            } else if (request.action === "play_track") {
                const token = await ensureSpotifyAccessTokenIsValid();
                if (!request.track || !request.track.name || !request.track.artist) {
                    sendMessageSafely({ action: "playback_error", message: "Invalid track data." }); return;
                }
                await playSpotifyTrack(request.track, isPremium, token);
            } else if (request.action === "get_track_details") {
                const token = await ensureSpotifyAccessTokenIsValid();
                if (!request.trackId) { sendMessageSafely({ action: "suggestion_error", message: "No track ID provided." }); return; }
                sendMessageSafely({ action: "loading_update", message: "Loading track details..." });
                const trackDetails = await getSpotifyTrackDetails(request.trackId, token);
                if (trackDetails) sendMessageSafely({ action: "suggestion_result", track: trackDetails, history: suggestionState.excludedSuggestions });
                else sendMessageSafely({ action: "suggestion_error", message: "Failed to load track details." });
            } else if (request.action === "get_recently_played") {
                const token = await ensureSpotifyAccessTokenIsValid();
                const recentlyPlayedUrl = `${SPOTIFY_API_BASE_URL}/me/player/recently-played?limit=20`;
                try {
                    const response = await fetch(recentlyPlayedUrl, {
                        headers: { 'Authorization': 'Bearer ' + token }
                    });
                    if (!response.ok) {
                        const errorBody = await response.text();
                        throw new Error(`Spotify Recently Played API error: ${response.status} - ${errorBody}`);
                    }
                    const data = await response.json();
                    if (data.items) {
                        const tracks = data.items.map(item => {
                            const track = item.track;
                            if (!track) return null;
                            return {
                                id: track.id,
                                uri: track.uri,
                                name: track.name,
                                artist: track.artists.map(a => a.name).join(', '),
                                albumArtUrl: track.album && track.album.images.length > 0 ? track.album.images[0].url : null,
                                external_urls: track.external_urls
                            };
                        }).filter(Boolean);
                        sendMessageSafely({ action: "recently_played_result", tracks: tracks });
                    } else {
                        sendMessageSafely({ action: "recently_played_result", tracks: [] });
                    }
                } catch (error) {
                    console.error("Error fetching recently played tracks:", error);
                    sendMessageSafely({ action: "recently_played_error", message: `Error loading recent tracks: ${error.message}` });
                }
            }
            else if (request.action === "suggest_track_spotify_only") {
                await handleSpotifyOnlySuggestion(request);
            }
            else if (request.action === "suggest_track") {
                const token = await ensureSpotifyAccessTokenIsValid();
                let currentCriteria = {
                    type: request.type, trackType: request.trackType || '',
                    language: request.language || 'any',
                    decade: request.decade || '', vocalPreference: request.vocalPreference || 'any',
                };
                if (request.type === 'criteria') currentCriteria.criteria = request.criteria || {};
                else currentCriteria.example = request.example || '';
                const isFromTrackSimilar = request.type === 'track_similar';
                if (!isFromTrackSimilar && !areCriteriaEqual(currentCriteria, suggestionState.lastCriteria)) {
                    suggestionState.excludedSuggestions = [];
                }
                let basePrompt = "", trackTypeDesc = "";
                if (request.type === "criteria") {
                    const { genre, mood, rhythm } = currentCriteria.criteria || {};
                    if (currentCriteria.trackType === "mainstream") trackTypeDesc = GEMINI_PROMPT_MAINSTREAM_SUFFIX;
                    else if (currentCriteria.trackType === "underground") trackTypeDesc = GEMINI_PROMPT_UNDERGROUND_SUFFIX;
                    basePrompt = GEMINI_PROMPT_CRITERIA_BASE.replace("{rhythm}", rhythm || '').replace("{mood}", mood || '').replace("{genre}", genre || '').replace("{trackTypeDescription}", trackTypeDesc);
                    if (currentCriteria.vocalPreference === 'vocal') basePrompt += GEMINI_PROMPT_VOCAL_SUFFIX;
                    else if (currentCriteria.vocalPreference === 'instrumental') basePrompt += GEMINI_PROMPT_INSTRUMENTAL_SUFFIX;
                } else if (request.type === "example_similar" || request.type === "track_similar") {
                    basePrompt = GEMINI_PROMPT_EXAMPLE_BASE.replace("{example}", currentCriteria.example || '');
                } else if (request.type === "example_direct") {
                    basePrompt = GEMINI_PROMPT_DIRECT_BASE.replace("{description}", currentCriteria.example || '');
                }
                if (!basePrompt) throw new Error("Invalid request type.");
                let finalPrompt = basePrompt;
                if (currentCriteria.decade) finalPrompt += GEMINI_PROMPT_DECADE_SUFFIX.replace("{decade}", currentCriteria.decade);

                if (currentCriteria.language && currentCriteria.language !== 'any') {
                    finalPrompt += GEMINI_PROMPT_LANGUAGE_SUFFIX.replace(/{language}/g, currentCriteria.language);
                }

                if (suggestionState.excludedSuggestions.length > 0) {
                    const excludeList = suggestionState.excludedSuggestions.map(item => `'${(item.title || '').replace(/'/g, "\\'")}' by ${(item.artist || '').replace(/'/g, "\\'")}`).join(', ');
                    finalPrompt += GEMINI_PROMPT_EXCLUDE_INSTRUCTION.replace("{excluded_list}", excludeList);
                }
                finalPrompt += GEMINI_PROMPT_JSON_FORMAT_INSTRUCTION;
                sendMessageSafely({ action: "loading_update", message: "Querying AI..." });
                const suggestionsArray = await getGeminiSuggestion(finalPrompt);
                if (!suggestionsArray || suggestionsArray.length === 0) {
                    sendMessageSafely({ action: "suggestion_error", message: "AI failed to provide suggestions." }); return;
                }
                let foundTrack = null;
                for (let i = 0; i < suggestionsArray.length; i++) {
                    sendMessageSafely({ action: "loading_update", message: `Checking on Spotify (${i + 1}/${suggestionsArray.length})...` });
                    const { title: suggTitle, artist: suggArtist } = suggestionsArray[i];
                    if (!suggTitle || !suggArtist) continue;
                    if (isTrackExcluded({ name: suggTitle, artist: suggArtist })) continue;
                    let track = await searchSpotifyTrack(suggTitle, suggArtist, token);
                    if (track && isTrackExcluded(track)) track = null;
                    if (!track) {
                        track = await RelaxedSearchSpotifyTrack(suggTitle, suggArtist, token);
                        if (track && isTrackExcluded(track)) track = null;
                    }
                    if (track) { foundTrack = track; break; }
                    else {
                        if (!suggestionState.excludedSuggestions.some(item => (item.title || '').toLowerCase() === suggTitle.toLowerCase() && (item.artist || '').toLowerCase() === suggArtist.toLowerCase())) {
                            suggestionState.excludedSuggestions.push({ title: suggTitle, artist: suggArtist, id: null, uri: null });
                        }
                    }
                }
                if (foundTrack) {
                    if (!isTrackExcluded(foundTrack)) {
                        suggestionState.excludedSuggestions.push({ title: foundTrack.name, artist: foundTrack.artist, id: foundTrack.id, uri: foundTrack.uri });
                    }
                    if (!isFromTrackSimilar) suggestionState.lastCriteria = currentCriteria;
                    await saveSuggestionState();
                    sendMessageSafely({ action: "suggestion_result", track: foundTrack, history: suggestionState.excludedSuggestions });
                } else {
                    await saveSuggestionState();
                    sendMessageSafely({ action: "suggestion_error", message: "Could not find a matching track on Spotify from AI suggestions." });
                }
            }
        } catch (error) {
            console.error(`Error processing action ${request.action}:`, error);
            const errorMessage = error.message || "Unknown error occurred.";
            if (request.action === "suggest_track" || request.action === "suggest_track_spotify_only" || request.action === "get_track_details") {
                sendMessageSafely({ action: "suggestion_error", message: `Error: ${errorMessage}` });
            } else if (request.action === "play_track") {
                sendMessageSafely({ action: "playback_error", message: `Error: ${errorMessage}` });
            } else {
                sendMessageSafely({ action: "general_error", message: `Error: ${errorMessage}` });
            }
        }
    })();
    return true;
});
