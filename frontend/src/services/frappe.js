// frappe.js - ERPNext/Frappe Integration Service for Island Chill Bottling App
import { CONFIG } from '../config';

// Sentinel error thrown when an identical request is already in-flight.
// Callers can check `err instanceof DuplicateRequestError` to silently ignore double-click events.
export class DuplicateRequestError extends Error {
  constructor(key) {
    super(`duplicate_request:${key}`);
    this.name = 'DuplicateRequestError';
  }
}

const STORAGE_KEYS = {
  CONNECTION: 'fiji_frappe_connection',
};

class FrappeService {
  constructor() {
    this.connection = this.getConnectionSettings();
    // Tracks in-flight mutating requests to prevent accidental duplicate submissions
    this._pendingRequests = new Set();
    this._sessionExpiredCallbacks = [];
    this._isSessionExpiring = false;
  }

  onSessionExpired(callback) {
    if (typeof callback === 'function') {
      this._sessionExpiredCallbacks.push(callback);
      return () => {
        this._sessionExpiredCallbacks = this._sessionExpiredCallbacks.filter(cb => cb !== callback);
      };
    }
    return () => {};
  }

  isSessionExpiredError(status, messageStr) {
    if (status === 401) return true;
    const msg = (messageStr || '').toLowerCase();
    if (
      msg.includes('logged out') ||
      msg.includes('login to access') ||
      msg.includes('session expired') ||
      msg.includes('sessionexpired') ||
      msg.includes('invalid session') ||
      msg.includes('authentication failed') ||
      msg.includes('user guest')
    ) {
      return true;
    }
    return false;
  }

  triggerSessionExpired(reason = 'Session expired') {
    if (this._isSessionExpiring) return;
    this._isSessionExpiring = true;
    console.warn('[FrappeService] Session expired / logged out:', reason);

    this.logout();

    if (this._sessionExpiredCallbacks) {
      this._sessionExpiredCallbacks.forEach(cb => {
        try { cb(reason); } catch (e) { console.error('Session expired callback error:', e); }
      });
    }

    setTimeout(() => {
      this._isSessionExpiring = false;
    }, 2000);
  }

  async checkSessionStatus() {
    if (!this.connection.isLive) return true;

    try {
      const baseUrl = this.resolveUrl(this.connection.url);
      const auth = this.getAuthHeader();
      const headers = { Accept: 'application/json' };
      if (auth) headers['Authorization'] = auth;

      const response = await fetch(`${baseUrl}/api/method/frappe.auth.get_logged_user`, {
        method: 'GET',
        headers,
        credentials: 'include'
      });

      if (response.status === 401 || response.status === 403) {
        this.triggerSessionExpired('Session invalid (401/403)');
        return false;
      }

      const json = await response.json().catch(() => null);
      const user = json?.message;
      if (!user || user === 'Guest') {
        this.triggerSessionExpired('Session logged out');
        return false;
      }
      return true;
    } catch (e) {
      // Network hiccup, do not trigger session logout
      return true;
    }
  }

  getConnectionSettings() {
    const connStr = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEYS.CONNECTION) : null;
    if (connStr) {
      try {
        const conn = JSON.parse(connStr);
        if (!conn.url) conn.url = CONFIG.ERPNEXT_SERVER_URL;
        if (conn.user && conn.user !== 'Guest' && conn.connected !== false) {
          conn.isLive = true;
          conn.connected = true;
        } else {
          conn.isLive = false;
          conn.connected = false;
          conn.user = '';
        }
        return conn;
      } catch {
        return { isLive: false, url: CONFIG.ERPNEXT_SERVER_URL, apiKey: '', apiSecret: '', username: '', password: '', user: '', role: '', connected: false, defaultCompany: 'Carpenters Waters (Fiji) PTE Limited' };
      }
    }
    return { isLive: false, url: CONFIG.ERPNEXT_SERVER_URL, apiKey: '', apiSecret: '', username: '', password: '', user: '', role: '', connected: false, defaultCompany: 'Carpenters Waters (Fiji) PTE Limited' };
  }

  setConnectionSettings(settings) {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEYS.CONNECTION, JSON.stringify(settings));
    }
    this.connection = settings;
  }

  resolveUrl(url) {
    if (!url) return '';
    const clean = url.endsWith('/') ? url.slice(0, -1) : url;

    if (typeof window !== 'undefined') {
      const origin = window.location.origin;
      const cleanOrigin = origin.endsWith('/') ? origin.slice(0, -1) : origin;
      if (clean === cleanOrigin) {
        return '';
      }

      const hostname = window.location.hostname;
      if (hostname === 'localhost' || hostname === '127.0.0.1') {
        return '';
      }
    }

    if (
      clean.includes('vms.advtinni.com') ||
      clean.includes('192.168.101.129') ||
      clean === CONFIG.ERPNEXT_SERVER_URL
    ) {
      return '';
    }
    return clean;
  }

  getAuthHeader() {
    const { apiKey, apiSecret } = this.connection;
    if (apiKey && apiSecret) {
      return `token ${apiKey}:${apiSecret}`;
    }
    return '';
  }

  getCsrfToken() {
    if (typeof window === 'undefined') return '';
    if (window.csrf_token && window.csrf_token !== '{{ frappe.session.csrf_token }}') {
      return window.csrf_token;
    }
    if (window.frappe?.csrf_token && window.frappe.csrf_token !== '{{ frappe.session.csrf_token }}') {
      return window.frappe.csrf_token;
    }
    const metaTag = document.querySelector('meta[name="csrf-token"]')?.getAttribute('content');
    if (metaTag && metaTag !== '{{ frappe.session.csrf_token }}') {
      return metaTag;
    }

    try {
      if (typeof document !== 'undefined' && document.cookie) {
        const match = document.cookie.match(/(?:^|;\s*)csrf_token=([^;]+)/);
        if (match && match[1]) {
          const val = decodeURIComponent(match[1]);
          if (val && val !== '{{ frappe.session.csrf_token }}') {
            return val;
          }
        }
      }
    } catch (e) {
      console.warn('[FrappeService] Error reading csrf_token cookie:', e);
    }
    return '';
  }

  attachCsrfHeader(headers = {}) {
    const auth = this.getAuthHeader();
    if (auth) {
      headers['Authorization'] = auth;
    }

    const csrfToken = this.getCsrfToken();
    if (csrfToken) {
      headers['X-Frappe-CSRF-Token'] = csrfToken;
      headers['X-CSRF-Token'] = csrfToken;
    }
    return headers;
  }

  async refreshCsrfToken() {
    try {
      const baseUrl = this.resolveUrl(this.connection.url);
      const res = await fetch(`${baseUrl}/api/method/frappe.auth.get_logged_user`, {
        method: 'GET',
        credentials: 'include'
      });
      if (res.ok) {
        const freshToken = this.getCsrfToken();
        if (freshToken) {
          window.csrf_token = freshToken;
        }
      }
    } catch (e) {
      console.warn('[FrappeService] Could not refresh CSRF token:', e);
    }
  }

  cleanFrappeError(value) {
    let message = value || 'ERPNext request failed';

    if (Array.isArray(message)) {
      message = message.join(' ');
    }

    if (typeof message !== 'string') {
      try {
        message = JSON.stringify(message);
      } catch {
        message = String(message);
      }
    }

    const parseMessageText = (txt) => {
      if (typeof txt !== 'string') return txt;
      try {
        const p = JSON.parse(txt);
        if (p && typeof p === 'object') {
          if (Array.isArray(p)) {
            return p.map(parseMessageText).join(' ');
          }
          return p.message || p.title || JSON.stringify(p);
        }
      } catch {
        // Not a JSON string
      }
      return txt;
    };

    try {
      const parsed = JSON.parse(message);
      if (Array.isArray(parsed)) {
        message = parsed.map(item => {
          const cleanedItem = parseMessageText(item);
          if (typeof cleanedItem === 'string') return cleanedItem;
          return cleanedItem.message || cleanedItem.title || JSON.stringify(cleanedItem);
        }).join(' ');
      } else if (parsed && typeof parsed === 'object') {
        message = parsed.message || parsed.title || JSON.stringify(parsed);
      }
    } catch {
      // Not JSON, continue.
    }

    return String(message)
      .replace(/<a\b[^>]*>(.*?)<\/a>/gi, '$1')
      .replace(/<strong\b[^>]*>(.*?)<\/strong>/gi, '$1')
      .replace(/<[^>]*>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/\s+/g, ' ')
      .trim();
  }

  async callIslandChillMethod(methodName, payload = {}) {
    if (!this.connection.isLive) return { success: true, localOnly: true };

    const requestKey = `method:${methodName}:${JSON.stringify(payload)}`;
    if (!this._inFlightPromises) this._inFlightPromises = new Map();
    if (this._inFlightPromises.has(requestKey)) {
      return this._inFlightPromises.get(requestKey);
    }

    const promise = (async () => {
      const baseUrl = this.resolveUrl(this.connection.url);
      const headers = this.attachCsrfHeader({
        Accept: 'application/json',
        'Content-Type': 'application/json'
      });

      const fullMethod = methodName.startsWith('islandchill.')
        ? methodName
        : methodName.startsWith('workflow.')
          ? `islandchill.api.${methodName}`
          : `islandchill.api.manufacturing.${methodName}`;

      try {
        let response = await fetch(`${baseUrl}/api/method/${fullMethod}`, {
          method: 'POST',
          headers,
          credentials: 'include',
          body: JSON.stringify(payload)
        });

        let json = await response.json().catch(() => null);

        if (!response.ok || (json && (json.exc_type === 'CSRFTokenError' || String(json.exception || '').includes('CSRFTokenError')))) {
          const rawMessage =
            json?._server_messages ||
            json?.exception ||
            json?.exc ||
            json?.message ||
            response.statusText ||
            'ERPNext request failed';

          if (typeof rawMessage === 'string' && (rawMessage.includes('CSRFTokenError') || rawMessage.includes('Invalid Request'))) {
            console.warn('[FrappeService] CSRFTokenError encountered in callIslandChillMethod. Refreshing token & retrying...');
            await this.refreshCsrfToken();
            const freshHeaders = this.attachCsrfHeader({
              Accept: 'application/json',
              'Content-Type': 'application/json'
            });
            response = await fetch(`${baseUrl}/api/method/${fullMethod}`, {
              method: 'POST',
              headers: freshHeaders,
              credentials: 'include',
              body: JSON.stringify(payload)
            });
            json = await response.json().catch(() => null);
          }

          if (!response.ok) {
            if (['get_incidents', 'create_incident', 'update_incident_investigation'].includes(methodName)) {
              try {
                const fallbackResponse = await fetch(`${baseUrl}/api/method/islandchill.api.incident_engine.${methodName}`, {
                  method: 'POST',
                  headers,
                  credentials: 'include',
                  body: JSON.stringify(payload)
                });
                if (fallbackResponse.ok) {
                  const fbJson = await fallbackResponse.json().catch(() => null);
                  return fbJson?.message || fbJson;
                }
              } catch (_) {
                // Ignore fallback error and throw original error below
              }
            }

            const cleaned = this.cleanFrappeError(rawMessage);
            if (this.isSessionExpiredError(response.status, rawMessage)) {
              this.triggerSessionExpired(cleaned);
            }
            throw new Error(cleaned);
          }
        }

        return json?.message || json;
      } finally {
        this._inFlightPromises.delete(requestKey);
      }
    })();

    this._inFlightPromises.set(requestKey, promise);
    return promise;
  }

  async getPortalSession(url = CONFIG.ERPNEXT_SERVER_URL) {
    try {
      const baseUrl = this.resolveUrl(url || CONFIG.ERPNEXT_SERVER_URL);
      const userRes = await fetch(`${baseUrl}/api/method/frappe.auth.get_logged_user`, {
        method: 'GET',
        credentials: 'include',
        headers: { Accept: 'application/json' }
      });

      if (!userRes.ok) {
        return { authenticated: false, user: 'Guest', fullName: '', roles: [], isMES: false, isAdmin: false };
      }

      const userData = await userRes.json().catch(() => ({}));
      const userEmail = userData?.message;
      if (!userEmail || userEmail === 'Guest') {
        return { authenticated: false, user: 'Guest', fullName: '', roles: [], isMES: false, isAdmin: false };
      }

      const accessRes = await fetch(`${baseUrl}/api/method/islandchill.api.manufacturing.check_mes_access`, {
        method: 'GET',
        credentials: 'include',
        headers: { Accept: 'application/json' }
      });
      if (!accessRes.ok) {
        return { authenticated: false, user: 'Guest', fullName: '', roles: [], isMES: false, isAdmin: false };
      }

      const accessData = await accessRes.json().catch(() => ({}));
      const access = accessData?.message || {};
      return {
        authenticated: true,
        user: access.user || userEmail,
        fullName: access.full_name || userEmail,
        roles: Array.isArray(access.roles) ? access.roles : [],
        isMES: Boolean(access.is_mes),
        isAdmin: Boolean(access.is_admin),
        allowed: Boolean(access.allowed)
      };
    } catch {
      return { authenticated: false, user: 'Guest', fullName: '', roles: [], isMES: false, isAdmin: false };
    }
  }
  async login(url, usernameOrKey, passwordOrSecret, isLive = true, defaultCompany = 'Carpenters Waters (Fiji) PTE Limited') {
    try {
      const targetUrl = url || CONFIG.ERPNEXT_SERVER_URL;
      const baseUrl = this.resolveUrl(targetUrl);

      // Perform standard session-based login using POST to /api/method/login
      const response = await fetch(`${baseUrl}/api/method/login`, {
        method: 'POST',
        headers: {
          'Accept': 'application/json',
          'Content-Type': 'application/json'
        },
        credentials: 'include',
        body: JSON.stringify({
          usr: usernameOrKey,
          pwd: passwordOrSecret
        })
      });

      if (!response.ok) {
        throw new Error('Connection failed: Invalid credentials or URL is unreachable.');
      }

      await response.json().catch(() => null);

      const portalSession = await this.getPortalSession(targetUrl);
      if (!portalSession.authenticated) {
        throw new Error('Login failed: Invalid username or password.');
      }

      const fullName = portalSession.fullName;
      const userRoles = portalSession.roles;
      const isAdmin = portalSession.isAdmin;

      const settings = {
        isLive: true,
        url: targetUrl.endsWith('/') ? targetUrl.slice(0, -1) : targetUrl,
        username: usernameOrKey,
        password: passwordOrSecret,
        apiKey: '',
        apiSecret: '',
        connected: true,
        user: fullName,
        role: isAdmin ? 'System Administrator' : (userRoles[0] || 'Operations User'),
        roles: userRoles,
        isAdmin,
        defaultCompany
      };

      this.setConnectionSettings(settings);

      return {
        success: true,
        user: fullName,
        role: settings.role,
        roles: userRoles,
        isAdmin
      };
    } catch (error) {
      console.error('ERPNext login error:', error);
      return { success: false, message: error.message };
    }
  }

  async logout() {
    try {
      const baseUrl = this.resolveUrl(this.connection.url);
      const csrf = this.getCsrfToken();
      const headers = {
        'Accept': 'application/json',
        'Content-Type': 'application/json'
      };
      if (csrf) {
        headers['X-Frappe-CSRF-Token'] = csrf;
      }

      // Fast single call to robust backend endpoint
      await fetch(`${baseUrl}/api/method/islandchill.api.permissions.mes_logout`, {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({ csrf_token: csrf || '' })
      }).catch(() => {});
    } catch (e) {
      console.warn('Logout API call failed:', e);
    }

    // Purge all auth and session cookies client-side across all path scopes
    if (typeof document !== 'undefined') {
      const cookiesToClear = ['sid', 'system_user', 'user_id', 'full_name', 'user_image', 'user_lang'];
      cookiesToClear.forEach(name => {
        document.cookie = `${name}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:01 GMT; Max-Age=0;`;
        document.cookie = `${name}=; Path=/app; Expires=Thu, 01 Jan 1970 00:00:01 GMT; Max-Age=0;`;
        document.cookie = `${name}=; Path=/islandchill; Expires=Thu, 01 Jan 1970 00:00:01 GMT; Max-Age=0;`;
      });
    }

    // Clear storage and cached doctypes
    this._cachedConfiguredDoctypes = null;
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(STORAGE_KEYS.CONNECTION);
    }
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.clear();
    }

    this.setConnectionSettings({
      isLive: false,
      url: CONFIG.ERPNEXT_SERVER_URL,
      apiKey: '',
      apiSecret: '',
      username: '',
      password: '',
      connected: false,
      defaultCompany: 'Carpenters Waters (Fiji) PTE Limited'
    });
  }

  // Fetch active user's effective portal permissions (allowed_pages, allowed_forms)
  async getUserPortalPermissions() {
    if (!this.connection.isLive) return null;
    try {
      const baseUrl = this.resolveUrl(this.connection.url);
      const headers = this.attachCsrfHeader({
        Accept: 'application/json',
        'Content-Type': 'application/json'
      });
      const response = await fetch(`${baseUrl}/api/method/islandchill.api.permissions.get_user_portal_permissions`, {
        method: 'POST',
        headers,
        credentials: 'include'
      });
      if (response.ok) {
        const json = await response.json();
        return json?.message || json;
      }
    } catch (e) {
      console.warn('[FrappeService] Failed to fetch user portal permissions:', e);
    }
    return null;
  }

  // Generic Fetch wrapper
  async fetchERP(doctype, options = {}) {
    return this.fetchERPRecords(doctype, options, true);
  }

  // Fetch records using the current user's Frappe permissions.
  async fetchERPWithPermissions(doctype, options = {}) {
    return this.fetchERPRecords(doctype, options, false);
  }

  async fetchERPDocWithPermissions(doctype, docname) {
    if (!this.connection.isLive) return null;

    const baseUrl = this.resolveUrl(this.connection.url);
    const headers = {
      Accept: 'application/json',
      'Content-Type': 'application/json'
    };
    const auth = this.getAuthHeader();
    if (auth) headers.Authorization = auth;

    const response = await fetch(
      `${baseUrl}/api/resource/${encodeURIComponent(doctype)}/${encodeURIComponent(docname)}`,
      { method: 'GET', headers, credentials: 'include' }
    );

    if (!response.ok) {
      let message = `ERPNext API Error: ${response.statusText}`;
      try {
        const errData = await response.json();
        message = errData.exception || errData.message || errData._server_messages || message;
      } catch { }
      const cleaned = this.cleanFrappeError(message);
      if (this.isSessionExpiredError(response.status, message)) {
        this.triggerSessionExpired(cleaned);
      }
      throw new Error(cleaned);
    }

    const result = await response.json();
    return result.data;
  }

  async fetchERPRecords(doctype, options = {}, ignorePermissions = false) {
    if (!this.connection.isLive) return null;

    const { url } = this.connection;
    const baseUrl = this.resolveUrl(url);
    const headers = {
      'Accept': 'application/json',
      'Content-Type': 'application/json'
    };
    const auth = this.getAuthHeader();
    if (auth) headers['Authorization'] = auth;

    let queryParams = '';
    if (options.filters) queryParams += `&filters=${encodeURIComponent(JSON.stringify(options.filters))}`;
    if (options.fields) queryParams += `&fields=${encodeURIComponent(JSON.stringify(options.fields))}`;
    if (options.limit) queryParams += `&limit_page_length=${options.limit}`;
    if (options.start) queryParams += `&limit_start=${options.start}`;
    if (options.order_by) queryParams += `&order_by=${options.order_by}`;
    if (ignorePermissions) queryParams += `&ignore_permissions=true`;

    const fetchUrl = `${baseUrl}/api/resource/${encodeURIComponent(doctype)}?${queryParams.substring(1)}`;

    const response = await fetch(fetchUrl, {
      method: 'GET',
      headers,
      credentials: 'include'
    });

    if (!response.ok) {
      let message = `ERPNext API Error: ${response.statusText}`;
      try {
        const errData = await response.json();
        message = errData.exception || errData.message || errData._server_messages || message;
      } catch { }
      const cleaned = this.cleanFrappeError(message);
      if (this.isSessionExpiredError(response.status, message)) {
        this.triggerSessionExpired(cleaned);
      }
      throw new Error(cleaned);
    }

    const res = await response.json();
    return res.data;
  }

  // Generic Create / Update / Delete wrapper
  async makeRequest(method, doctype, docname = '', body = null) {
    if (!this.connection.isLive) return null;

    // Dedup guard for mutating requests (POST, PUT, DELETE) only
    const isMutating = ['POST', 'PUT', 'DELETE'].includes(method?.toUpperCase());
    const requestKey = isMutating ? `resource:${method}:${doctype}:${docname}` : null;
    if (requestKey) {
      if (this._pendingRequests.has(requestKey)) {
        console.warn(`[FrappeService] Duplicate request blocked: ${requestKey}`);
        throw new DuplicateRequestError(requestKey);
      }
      this._pendingRequests.add(requestKey);
    }

    const { url } = this.connection;
    const baseUrl = this.resolveUrl(url);
    const headers = this.attachCsrfHeader({
      'Accept': 'application/json',
      'Content-Type': 'application/json'
    });

    const fetchUrl = docname
      ? `${baseUrl}/api/resource/${encodeURIComponent(doctype)}/${encodeURIComponent(docname)}?ignore_permissions=true`
      : `${baseUrl}/api/resource/${encodeURIComponent(doctype)}?ignore_permissions=true`;

    try {
      let response = await fetch(fetchUrl, {
        method,
        headers,
        credentials: 'include',
        body: body ? JSON.stringify(body) : null
      });

      if (!response.ok) {
        let message = `ERPNext Request Failed: ${response.statusText}`;
        try {
          const errData = await response.json();
          message =
            errData._server_messages ||
            errData.exception ||
            errData.exc ||
            errData.message ||
            message;
        } catch { }

        if (typeof message === 'string' && (message.includes('CSRFTokenError') || message.includes('Invalid Request'))) {
          console.warn('[FrappeService] CSRFTokenError encountered in makeRequest. Refreshing token & retrying...');
          await this.refreshCsrfToken();
          const freshHeaders = this.attachCsrfHeader({
            'Accept': 'application/json',
            'Content-Type': 'application/json'
          });
          response = await fetch(fetchUrl, {
            method,
            headers: freshHeaders,
            credentials: 'include',
            body: body ? JSON.stringify(body) : null
          });
          if (!response.ok) {
            try {
              const retryErr = await response.json();
              message = retryErr._server_messages || retryErr.exception || retryErr.exc || retryErr.message || message;
            } catch { }
          }
        }

        if (!response.ok) {
          const cleaned = this.cleanFrappeError(message);
          if (this.isSessionExpiredError(response.status, message)) {
            this.triggerSessionExpired(cleaned);
          }
          throw new Error(cleaned);
        }
      }

      const res = await response.json();
      return res;
    } finally {
      if (requestKey) {
        this._pendingRequests.delete(requestKey);
      }
    }
  }

  // Fetch Work Orders (Paginated)
  async getWorkOrders(limit = 20, start = 0) {
    if (this.connection.isLive) {
      try {
        const res = await this.fetchERP('Work Order', {
          fields: ['name', 'production_item', 'qty', 'produced_qty', 'planned_start_date', 'status', 'bom_no', 'custom_production_line'],
          limit,
          start,
          order_by: 'creation desc'
        });

        if (res && res.length > 0) {
          return res.map(wo => ({
            id: wo.name,
            product: wo.production_item,
            item: wo.production_item,
            quantity: Number(wo.qty || 0),
            produced: Number(wo.produced_qty || 0),
            plannedStart: wo.planned_start_date || '',
            status: wo.status === 'Submitted' ? 'Pending' : (wo.status === 'Not Started' ? 'Pending' : wo.status),
            bomNo: wo.bom_no || '',
            lineNo: wo.custom_production_line || 'Filling Line 1',
            batchSize: Number(wo.qty || 0),
            jobCards: [] // Filled in locally or mock
          }));
        }
        return [];
      } catch (e) {
        console.error('Failed to fetch Work Orders :', e);
        throw e;
      }
    }
    return null;
  }

  // Fetch Work Orders Count
  async getWorkOrdersCount() {
    if (this.connection.isLive) {
      try {
        const { url } = this.connection;
        const baseUrl = this.resolveUrl(url);
        const headers = {
          'Accept': 'application/json',
          'Content-Type': 'application/json'
        };
        const auth = this.getAuthHeader();
        if (auth) headers['Authorization'] = auth;

        const response = await fetch(`${baseUrl}/api/method/frappe.client.get_count`, {
          method: 'POST',
          headers,
          credentials: 'include',
          body: JSON.stringify({ doctype: 'Work Order' })
        });

        if (response.ok) {
          const res = await response.json();
          return Number(res.message || 0);
        }
      } catch (e) {
        console.error('Failed to fetch Work Orders count :', e);
      }
    }
    return 0;
  }

  // Create Work Order
  async createWorkOrder(woData) {
    if (this.connection.isLive) {
      try {
        const res = await this.callIslandChillMethod('create_islandchill_work_order', {
          production_item: woData.product,
          qty: woData.quantity,
          planned_start_date: woData.plannedStart ? woData.plannedStart.replace(' ', 'T') : '',
          bom_no: woData.bomNo,
          company: woData.company || this.connection.defaultCompany || 'Carpenters Waters (Fiji) PTE Limited',
          source_warehouse: woData.sourceWarehouse || null,
          wip_warehouse: woData.wipWarehouse || null,
          fg_warehouse: woData.fgWarehouse || null,
          scrap_warehouse: woData.scrapWarehouse || null,
          custom_extra_goods_warehouse: woData.extraGoodsWarehouse || null,
          production_line: woData.lineNo || 'Filling Line 1'
        });

        if (res && res.name) {
          return { success: true, name: res.name, production_line: res.production_line };
        }
        return res || { success: true };
      } catch (e) {
        console.error('Failed to create Work Order on ERPNext via custom API, falling back:', e);
        let operations = [];
        try {
          const bomRes = await this.makeRequest('GET', 'BOM', woData.bomNo);
          if (bomRes && bomRes.data && bomRes.data.operations) {
            operations = bomRes.data.operations.map(op => ({
              operation: op.operation,
              workstation: op.workstation,
              time_in_mins: Number(op.time_in_mins || 1.0)
            }));
          }
        } catch (bomErr) {
          console.warn('Failed to fetch BOM operations for Work Order creation:', bomErr);
        }

        const payload = {
          production_item: woData.product,
          qty: woData.quantity,
          planned_start_date: woData.plannedStart ? woData.plannedStart.replace(' ', 'T') : '',
          bom_no: woData.bomNo,
          company: woData.company || this.connection.defaultCompany || 'Carpenters Waters (Fiji) PTE Limited',
          source_warehouse: woData.sourceWarehouse || null,
          wip_warehouse: woData.wipWarehouse || null,
          fg_warehouse: woData.fgWarehouse || null,
          scrap_warehouse: woData.scrapWarehouse || null,
          custom_extra_goods_warehouse: woData.extraGoodsWarehouse || null,
          custom_production_line: woData.lineNo || 'Filling Line 1',
          operations: operations,
          docstatus: 1
        };
        Object.keys(payload).forEach(k => { if (payload[k] === null) delete payload[k]; });
        const response = await this.makeRequest('POST', 'Work Order', '', payload);
        return { success: true, name: response.data.name };
      }
    }
    return { success: true, name: `MFG-WO-2026-${Date.now().toString().slice(-5)}` };
  }

  // Update Work Order production line
  async updateWorkOrderLine(workOrder, productionLine) {
    if (this.connection.isLive) {
      try {
        const res = await this.callIslandChillMethod('update_work_order_line', {
          work_order: workOrder,
          production_line: productionLine
        });
        return res || { success: true };
      } catch (e) {
        console.error('Failed to update Work Order line on ERPNext:', e);
        throw e;
      }
    }
    return { success: true, work_order: workOrder, production_line: productionLine };
  }

  // Check raw materials availability in source warehouse for a BOM and batch quantity
  async checkRawMaterialsAvailability(bomNo, quantity, sourceWarehouse) {
    if (this.connection.isLive) {
      try {
        const res = await this.callIslandChillMethod('check_raw_materials_availability', {
          bom_no: bomNo,
          quantity: quantity,
          source_warehouse: sourceWarehouse
        });
        return res || { success: true, all_available: true, has_shortage: false, items: [] };
      } catch (e) {
        console.error('Failed to check raw materials stock availability:', e);
        return { success: false, all_available: true, has_shortage: false, items: [], error: e.message };
      }
    }
    return { success: true, all_available: true, has_shortage: false, items: [] };
  }

  // Generic document cancellation helper via custom whitelisted methods or frappe.client.cancel
  async cancelDoc(doctype, docName) {
    if (!this.connection.isLive) return { success: true };
    try {
      if (doctype === 'Work Order') {
        const res = await this.callIslandChillMethod('cancel_work_order', { work_order: docName });
        if (res && res.success) return { success: true };
      }
      if (doctype === 'Stock Entry') {
        const res = await this.callIslandChillMethod('cancel_stock_entry', { stock_entry: docName });
        if (res && res.success) return { success: true };
      }

      const { url } = this.connection;
      const baseUrl = this.resolveUrl(url);
      const headers = {
        'Accept': 'application/json',
        'Content-Type': 'application/json'
      };
      const auth = this.getAuthHeader();
      if (auth) {
        headers['Authorization'] = auth;
      } else {
        const csrfToken =
          window.csrf_token ||
          window.frappe?.csrf_token ||
          document.querySelector('meta[name="csrf-token"]')?.getAttribute('content');
        if (csrfToken) {
          headers['X-Frappe-CSRF-Token'] = csrfToken;
          headers['X-CSRF-Token'] = csrfToken;
        }
      }

      const response = await fetch(
        `${baseUrl}/api/method/frappe.client.cancel`,
        {
          method: 'POST',
          headers,
          credentials: 'include',
          body: JSON.stringify({ doctype: doctype, name: docName })
        }
      );

      if (!response.ok) {
        let msg = `Cancel failed for ${doctype} ${docName}: ${response.statusText}`;
        try {
          const err = await response.json();
          msg = err.exception || err._server_messages || err.message || msg;
        } catch { }
        throw new Error(this.cleanFrappeError(msg));
      }
      const json = await response.json();
      if (json.exc) throw new Error(this.cleanFrappeError(json.exc));
      return { success: true };
    } catch (e) {
      console.error(`Failed to cancel ${doctype} ${docName}:`, e);
      throw e;
    }
  }

  // Generic document deletion helper via resource API
  async deleteDoc(doctype, docName) {
    if (!this.connection.isLive) return { success: true };
    try {
      const { url } = this.connection;
      const baseUrl = this.resolveUrl(url);
      const headers = {
        'Accept': 'application/json',
        'Content-Type': 'application/json'
      };
      const auth = this.getAuthHeader();
      if (auth) {
        headers['Authorization'] = auth;
      } else {
        const csrfToken =
          window.csrf_token ||
          window.frappe?.csrf_token ||
          document.querySelector('meta[name="csrf-token"]')?.getAttribute('content');
        if (csrfToken) {
          headers['X-Frappe-CSRF-Token'] = csrfToken;
          headers['X-CSRF-Token'] = csrfToken;
        }
      }

      const response = await fetch(
        `${baseUrl}/api/resource/${encodeURIComponent(doctype)}/${encodeURIComponent(docName)}`,
        { method: 'DELETE', headers, credentials: 'include' }
      );

      if (!response.ok) {
        let msg = `Delete failed for ${doctype} ${docName}: ${response.statusText}`;
        try {
          const err = await response.json();
          const raw = err.exception || err._server_messages || err.message || msg;
          if (raw && raw.includes('Submitted Record cannot be deleted')) {
            msg = `${doctype} must be Cancelled before it can be deleted. Please cancel it first, then delete.`;
          } else {
            msg = this.cleanFrappeError(raw);
          }
        } catch { }
        throw new Error(msg);
      }
      return { success: true };
    } catch (e) {
      console.error(`Failed to delete ${doctype} ${docName}:`, e);
      throw e;
    }
  }

  // Cancel a Work Order (uses the generic helper)
  async cancelWorkOrder(woName) {
    return this.cancelDoc('Work Order', woName);
  }

  // Delete a Work Order (uses the generic helper)
  async deleteWorkOrder(woName) {
    return this.deleteDoc('Work Order', woName);
  }

  // Query linked stock entries for a Work Order (for cascading cancel/delete checks)
  async getLinkedStockEntries(woName) {
    if (!this.connection.isLive) return [];
    try {
      const res = await this.fetchERP('Stock Entry', {
        fields: ['name', 'docstatus', 'stock_entry_type'],
        filters: [['work_order', '=', woName]],
        limit: 100
      });
      return res || [];
    } catch (e) {
      console.error(`Failed to fetch linked stock entries for ${woName}:`, e);
      return [];
    }
  }

  // Fetch GL (Accounting Ledger) entries for a submitted document (Stock Entry, etc.)
  async getGLEntriesForVoucher(voucherNo) {
    if (!this.connection.isLive) {
      // Mock GL entries
      return [
        { account: 'Stock In Hand - AD', debit: 1200, credit: 0, posting_date: '2026-07-13', cost_center: 'Main - AD', remarks: 'Auto created by Stock Entry' },
        { account: 'Raw Materials - AD', debit: 0, credit: 1200, posting_date: '2026-07-13', cost_center: 'Main - AD', remarks: 'Auto created by Stock Entry' }
      ];
    }
    try {
      const res = await this.fetchERP('GL Entry', {
        fields: ['account', 'debit', 'credit', 'posting_date', 'cost_center', 'remarks', 'against', 'party', 'party_type'],
        filters: [
          ['voucher_no', '=', voucherNo],
          ['is_cancelled', '=', 0]
        ],
        order_by: 'creation asc',
        limit: 100
      });
      return res || [];
    } catch (e) {
      console.error(`Failed to fetch GL Entries for ${voucherNo}:`, e);
      return [];
    }
  }

  // Create Stock Entry (Material Transfer for Manufacture)
  async createStockEntry(seData) {
    if (this.connection.isLive) {
      try {
        console.log("STOCK ENTRY DATA", seData);
        console.log("WORK ORDER SENT", seData.workOrder);
        const payload = {
          stock_entry_type: "Material Transfer for Manufacture",
          work_order: seData.workOrder,
          company: seData.company || this.connection.defaultCompany || 'Carpenters Waters (Fiji) PTE Limited',
          posting_date: seData.postingDate,
          posting_time: seData.postingTime,
          docstatus: 1, // Submitted
          items: seData.items.map(item => ({
            item_code: item.code,
            qty: Number(item.qty),
            s_warehouse: item.sourceWarehouse || seData.sourceWarehouse || "Stores - AD",
            t_warehouse: item.targetWarehouse || seData.targetWarehouse || "Work In Progress - AD",
            uom: item.unit,
            stock_uom: item.unit
          }))
        };
        const response = await this.makeRequest('POST', 'Stock Entry', '', payload);
        return { success: true, name: response.data.name };
      } catch (e) {
        console.error('Failed to create Stock Entry on ERPNext:', e);
        throw e;
      }
    }
    return { success: true, name: `MAT-STE-2026-${Date.now().toString().slice(-5)}` };
  }


  async getStockEntryForWorkOrder(workOrder) {
    if (!this.connection.isLive) return null;

    const { url } = this.connection;
    const baseUrl = this.resolveUrl(url);

    const response = await fetch(
      `${baseUrl}/api/method/islandchill.api.manufacturing.get_stock_entry_for_work_order?work_order=${encodeURIComponent(workOrder)}`,
      {
        method: 'GET',
        headers: {
          'Accept': 'application/json'
        },
        credentials: 'include'
      }
    );

    if (!response.ok) {
      let message = 'Failed to fetch Stock Entry draft';
      try {
        const err = await response.json();
        message = err.exception || err.message || err._server_messages || message;
      } catch { }
      throw new Error(this.cleanFrappeError(message));
    }

    const json = await response.json();
    return json.message || null;
  }

  // Save or update Stock Entry Draft through backend Python method.
  async saveStockEntryDraft(data) {
    if (!this.connection.isLive) {
      return {
        success: true,
        name: data.stockEntryName || `DEMO-SE-${Date.now().toString().slice(-6)}`
      };
    }

    const { url } = this.connection;
    const baseUrl = this.resolveUrl(url);

    const headers = this.attachCsrfHeader({
      'Accept': 'application/json',
      'Content-Type': 'application/json'
    });

    const response = await fetch(
      `${baseUrl}/api/method/islandchill.api.manufacturing.save_stock_entry_draft`,
      {
        method: 'POST',
        headers,
        credentials: 'include',
        body: JSON.stringify({
          work_order: data.workOrder,
          company: data.company || this.connection.defaultCompany || 'Carpenters Waters (Fiji) PTE Limited',
          posting_date: data.postingDate,
          posting_time: data.postingTime,
          stock_entry_name: data.stockEntryName || '',
          items: data.items || []
        })
      }
    );

    if (!response.ok) {
      let message = 'Failed to save Stock Entry draft';
      try {
        const err = await response.json();
        message = err.exception || err.message || err._server_messages || message;
      } catch { }
      throw new Error(this.cleanFrappeError(message));
    }

    const json = await response.json();
    return json.message;
  }

  // Submit saved Stock Entry Draft through backend Python method.
  async submitStockEntry(stockEntryName) {
    if (!this.connection.isLive) {
      return { success: true };
    }

    const { url } = this.connection;
    const baseUrl = this.resolveUrl(url);

    const headers = this.attachCsrfHeader({
      'Accept': 'application/json',
      'Content-Type': 'application/json'
    });

    const response = await fetch(
      `${baseUrl}/api/method/islandchill.api.manufacturing.submit_stock_entry`,
      {
        method: 'POST',
        headers,
        credentials: 'include',
        body: JSON.stringify({
          stock_entry_name: stockEntryName
        })
      }
    );

    if (!response.ok) {
      let message = 'Failed to submit Stock Entry';
      try {
        const err = await response.json();
        message = err.exception || err.message || err._server_messages || message;
      } catch { }
      throw new Error(this.cleanFrappeError(message));
    }

    const json = await response.json();
    return json.message;
  }

  // Fetch manufacturable items from active submitted BOMs.
  // This is the safest list for Work Order creation because every returned item has at least one usable BOM.
  async getManufacturableItems(limit = 300) {
    if (!this.connection.isLive) return null;

    try {
      const boms = await this.callIslandChillMethod('get_all_boms_list', { limit });

      if (!boms || boms.length === 0) return [];

      const unique = new Map();

      for (const bom of boms) {
        const code = bom.item || bom.itemCode;
        if (!code || unique.has(code)) continue;

        unique.set(code, {
          code,
          name: bom.productName || bom.item || code,
          unit: bom.unit || 'Nos',
          defaultBom: bom.id || bom.name
        });
      }

      const codes = Array.from(unique.keys());

      try {
        const items = await this.callIslandChillMethod('get_all_inventory_items', { limit: 200 });

        if (items && items.length > 0) {
          for (const item of items) {
            const code = item.item_code || item.code || item.name;
            if (unique.has(code)) {
              unique.set(code, {
                ...unique.get(code),
                code,
                name: item.item_name || item.name || unique.get(code).name || code,
                unit: item.stock_uom || item.unit || unique.get(code).unit || 'Nos'
              });
            }
          }
        }
      } catch (itemErr) {
        console.warn('Could not enrich manufacturable items from Item doctype:', itemErr);
      }

      return Array.from(unique.values()).sort((a, b) =>
        (a.name || a.code).localeCompare(b.name || b.code)
      );
    } catch (e) {
      console.error('Failed to fetch manufacturable items :', e);
      return [];
    }
  }

  async getStockEntriesForItem(itemCode) {
    if (this.connection.isLive) {
      try {
        const res = await this.fetchERP('Stock Entry', {
          fields: ['name', 'stock_entry_type', 'work_order', 'posting_date', 'posting_time', 'company', 'docstatus'],
          filters: [
            ['Stock Entry Detail', 'item_code', '=', itemCode]
          ],
          limit: 20
        });
        return res || [];
      } catch (e) {
        console.error('Failed to fetch stock entries for item:', e);
        return [];
      }
    }
    return [];
  }

  async getAllStockEntries(limit = 200) {
    if (this.connection.isLive) {
      try {
        const res = await this.fetchERP('Stock Entry', {
          fields: ['name', 'stock_entry_type', 'work_order', 'posting_date', 'posting_time', 'company', 'docstatus'],
          filters: [
            ['docstatus', '=', 1],
            ['work_order', '!=', ''],
            ['posting_date', '>=', '2026-07-13']
          ],
          order_by: 'posting_date desc',
          limit
        });
        return (res || []).filter(e => e.work_order);
      } catch (e) {
        console.error('Failed to fetch all stock entries:', e);
        return [];
      }
    }
    return [];
  }

  async getStockEntryDetails(name) {
    if (this.connection.isLive) {
      try {
        const res = await this.makeRequest('GET', 'Stock Entry', name);
        return res?.data;
      } catch (e) {
        console.error(`Failed to fetch Stock Entry ${name}:`, e);
        throw e;
      }
    }
    return null;
  }

  async getCompanies() {
    if (this.connection.isLive) {
      try {
        const res = await this.callIslandChillMethod('get_companies_list');
        return res || [];
      } catch (e) {
        console.error('Failed to fetch Companies:', e);
        return [];
      }
    }
    // Mock companies for local mode
    return [
      { name: 'Carpenters Waters (Fiji) PTE Limited', company_name: 'Carpenters Waters (Fiji) PTE Limited' },
      { name: 'Island Chill Fiji', company_name: 'Island Chill Fiji' },
      { name: 'Oceanic Bottling', company_name: 'Oceanic Bottling' }
    ];
  }

  // Backward-compatible function used by App.jsx.
  // First tries manufacturable BOM items; falls back to Finished Goods item group if BOM lookup returns nothing.
  async getFinishedGoods(limit = 300) {
    if (this.connection.isLive) {
      try {
        const manufacturable = await this.getManufacturableItems(limit);
        if (manufacturable && manufacturable.length > 0) return manufacturable;

        const res = await this.callIslandChillMethod('get_all_inventory_items', { limit });

        if (res && res.length > 0) {
          return res.map(item => ({
            code: item.item_code || item.code || item.name,
            name: item.item_name || item.name || item.code,
            unit: item.stock_uom || item.unit || 'Nos'
          }));
        }

        return [];
      } catch (e) {
        console.error('Failed to fetch Finished Goods :', e);
        return [];
      }
    }

    return null;
  }

  // Fetch active submitted BOMs for a specific production item.
  async getBOMsForItem(itemCode, limit = 100) {
    if (this.connection.isLive) {
      try {
        if (!itemCode) return [];

        const res = await this.callIslandChillMethod('get_boms_for_item', { item_code: itemCode, limit });
        return res || [];
      } catch (e) {
        console.error(`Failed to fetch BOMs for ${itemCode} :`, e);
        return [];
      }
    }

    return [];
  }

  // Fetch BOM operations dynamically
  async getBOMOperations(bomId) {
    if (this.connection.isLive) {
      try {
        const res = await this.makeRequest('GET', 'BOM', bomId);
        if (res && res.data && res.data.operations && res.data.operations.length > 0) {
          return res.data.operations.map((op, idx) => ({
            id: op.name || `op-${idx}-${Date.now()}`,
            operation: op.operation,
            station: op.workstation || 'General Station',
            status: 'Not Started',
            operator: '',
            remarks: '',
            remarksList: []
          }));
        }
      } catch (e) {
        console.error(`Failed to fetch operations for BOM ${bomId}:`, e);
      }
    }
    return null;
  }

  // Update Work Order
  async updateWorkOrder(woId, updateData) {
    if (this.connection.isLive) {
      try {
        const payload = {};
        if (updateData.produced !== undefined) payload.produced_qty = updateData.produced;
        if (updateData.quantity !== undefined) payload.qty = updateData.quantity;

        if (Object.keys(payload).length > 0) {
          const response = await this.makeRequest('PUT', 'Work Order', woId, payload);
          return { success: true, data: response?.data };
        }
        return { success: true };
      } catch (e) {
        console.error('Failed to update Work Order on ERPNext:', e);
        throw e;
      }
    }
    return { success: true };
  }

  // Delete Work Order
  async deleteWorkOrder(woId) {
    if (this.connection.isLive) {
      try {
        await this.makeRequest('DELETE', 'Work Order', woId);
        return { success: true };
      } catch (e) {
        console.error('Failed to delete Work Order on ERPNext:', e);
        throw e;
      }
    }
    return { success: true };
  }

  // Push work order updates to ERPNext (if connected)
  async syncWorkOrderToERP(workOrder) {
    return this.updateWorkOrder(workOrder.id, workOrder);
  }

  // Push Job Card status to ERPNext
  async syncJobCardToERP(jobCardId, status, remarks = '') {
    if (!this.connection.isLive) return { success: true, localOnly: true };

    try {
      let erpStatus = 'Open';
      if (status === 'Work In Progress' || status === 'In Progress') erpStatus = 'Work In Progress';
      if (status === 'On Hold' || status === 'Paused') erpStatus = 'On Hold';
      if (status === 'Material Transferred') erpStatus = 'Material Transferred';
      if (status === 'Submitted') erpStatus = 'Submitted';
      if (status === 'Cancelled') erpStatus = 'Cancelled';
      if (status === 'Completed') erpStatus = 'Completed';

      const payload = {
        status: erpStatus,
        remarks: remarks
      };

      await this.makeRequest('PUT', 'Job Card', jobCardId, payload);

      if (remarks) {
        try {
          const lines = remarks.trim().split('\n');
          const lastLine = lines[lines.length - 1];
          const commentPayload = {
            comment_doctype: 'Job Card',
            comment_docname: jobCardId,
            content: lastLine || remarks,
            comment_by: this.connection.username || 'operator'
          };
          await this.makeRequest('POST', 'Comment', '', commentPayload);
        } catch (commentErr) {
          console.warn('Failed to post comment to Job Card:', commentErr);
        }
      }

      return { success: true };
    } catch (e) {
      console.error('Failed to sync Job Card :', e);
      return { success: false, error: e.message };
    }
  }



  async startJobCard(jobCardId, { employee, remarks = '', actualStartTime = '' } = {}) {
    return this.callIslandChillMethod('start_job_card', {
      job_card: jobCardId,
      employee,
      remarks,
      actual_start_time: actualStartTime
    });
  }

  async pauseJobCard(jobCardId, { remarks = '', actualEndTime = '' } = {}) {
    // ERPNext pause uses the employees already stored on the Job Card/time_logs.
    // Do not pass employee here.
    return this.callIslandChillMethod('pause_job_card', {
      job_card: jobCardId,
      remarks,
      actual_end_time: actualEndTime
    });
  }

  async resumeJobCard(jobCardId, { remarks = '', actualStartTime = '' } = {}) {
    // ERPNext resume uses the existing Job Card employee table and adds a new time_log row.
    // Do not pass employee here.
    return this.callIslandChillMethod('resume_job_card', {
      job_card: jobCardId,
      remarks,
      actual_start_time: actualStartTime
    });
  }

  async submitJobCard(jobCardId, { remarks = '', actualEndTime = '', qty = null, forQuantity = null, looseQty = 0, processLossQty = 0 } = {}) {
    // ERPNext completion closes the active time log, fills completed_qty, and submits.
    return this.callIslandChillMethod('submit_job_card', {
      job_card: jobCardId,
      remarks,
      actual_end_time: actualEndTime,
      qty,
      for_quantity: forQuantity,
      loose_qty: looseQty,
      process_loss_qty: processLossQty
    });
  }

  async getItemUoms(itemCode) {
    return this.callIslandChillMethod('get_item_uoms', { item_code: itemCode });
  }

  async finishWorkOrder(workOrderId, { qty = null, processLossQty = null, scrapItems = null, company = null, submit = 1, postingDate = null, postingTime = null, extraQty = null, extraUom = null } = {}) {
    return this.callIslandChillMethod('finish_work_order', {
      work_order: workOrderId,
      qty,
      process_loss_qty: processLossQty,
      scrap_items: scrapItems,
      company,
      submit,
      posting_date: postingDate,
      posting_time: postingTime,
      extra_qty: extraQty,
      extra_uom: extraUom
    });
  }

  async changeWorkOrderStatus(workOrderId, status) {
    return this.callIslandChillMethod('change_work_order_status', {
      work_order: workOrderId,
      status
    });
  }


  async addJobCardComment(jobCardId, content, operator = '') {
    return this.callIslandChillMethod('add_job_card_comment', {
      job_card: jobCardId,
      content,
      operator
    });
  }

  async getJobCardComments(jobCardId) {
    const res = await this.callIslandChillMethod('get_job_card_comments', {
      job_card: jobCardId
    });
    return res?.comments || [];
  }

  async forceWorkOrderInProgress(workOrder) {
    const baseUrl = this.resolveUrl(this.connection.url);

    const response = await fetch(
      `${baseUrl}/api/method/islandchill.api.manufacturing.force_work_order_in_progress`,
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-Frappe-CSRF-Token': window.csrf_token || window.frappe?.csrf_token || ''
        },
        credentials: 'include',
        body: JSON.stringify({ work_order: workOrder })
      }
    );

    if (!response.ok) {
      const err = await response.json().catch(() => null);
      throw new Error(err?.exception || err?.message || 'Failed to update Work Order status');
    }

    const json = await response.json();
    return json.message;
  }

  // Push stock updates to ERPNext (if connected)
  async syncStockToERP(itemCode, currentQty) {
    if (!this.connection.isLive) return { success: true, localOnly: true };

    try {
      const payload = {
        item_code: itemCode,
        warehouse: "Finished Goods - CWFL",
        qty: currentQty
      };
      await this.makeRequest('POST', 'Stock Reconciliation', '', {
        purpose: 'Stock Reconciliation',
        items: [payload]
      });
      return { success: true };
    } catch (e) {
      console.warn('Failed to push stock update to ERPNext (Reconciliation schema may differ):', e);
      return { success: false, error: e.message };
    }
  }

  // Fetch Employees for operator select matching keywords
  async getEmployees(searchQuery = '', limit = 50) {
    if (this.connection.isLive) {
      try {
        const res = await this.callIslandChillMethod('get_employees_list', { search_term: searchQuery, limit });
        return res || [];
      } catch (e) {
        console.error('Failed to fetch Employees :', e);
        return [];
      }
    }
    // Mock employees for simulation
    const mockEmployees = [
      { name: 'EMP-00001', employee_name: 'S. Prasad', gender: 'Male', date_of_birth: '1985-05-12', designation: 'Mixing Operator', status: 'Active' },
      { name: 'EMP-00002', employee_name: 'A. Naidu', gender: 'Female', date_of_birth: '1990-08-22', designation: 'Lab Technician', status: 'Active' },
      { name: 'EMP-00003', employee_name: 'K. Kumar', gender: 'Male', date_of_birth: '1988-12-05', designation: 'Packer', status: 'Active' },
      { name: 'EMP-00004', employee_name: 'L. Chaudhry', gender: 'Female', date_of_birth: '1992-03-15', designation: 'Supervisor', status: 'Active' },
      { name: 'EMP-00005', employee_name: 'R. Singh', gender: 'Male', date_of_birth: '1987-11-20', designation: 'Maintenance Engineer', status: 'Active' },
      { name: 'EMP-00006', employee_name: 'M. Fiji', gender: 'Male', date_of_birth: '1995-07-02', designation: 'Plant Operator', status: 'Active' },
      { name: 'EMP-00007', employee_name: 'Amit Patel', gender: 'Male', date_of_birth: '1983-09-25', designation: 'Forklift Operator', status: 'Active' },
      { name: 'EMP-00008', employee_name: 'Bila Ravu', gender: 'Male', date_of_birth: '1991-01-30', designation: 'QC Inspector', status: 'Active' },
      { name: 'EMP-00009', employee_name: 'David Prasad', gender: 'Male', date_of_birth: '1989-06-18', designation: 'Shift lead', status: 'Active' },
      { name: 'EMP-00010', employee_name: 'Elena Whippy', gender: 'Female', date_of_birth: '1994-02-14', designation: 'HR Assistant', status: 'Active' },
      { name: 'EMP-00011', employee_name: 'Fariq Ali', gender: 'Male', date_of_birth: '1992-10-08', designation: 'Store Keeper', status: 'Active' },
      { name: 'EMP-00012', employee_name: 'Grace Lal', gender: 'Female', date_of_birth: '1993-04-04', designation: 'Administrative Assistant', status: 'Active' }
    ];
    if (searchQuery) {
      return mockEmployees.filter(emp => emp.employee_name.toLowerCase().includes(searchQuery.toLowerCase())).slice(0, limit);
    }
    return mockEmployees.slice(0, limit);
  }

  async getMesNotifications(limit = 15) {
    if (this.connection.isLive) {
      try {
        const res = await this.callIslandChillMethod('get_mes_notifications', { limit });
        if (res && Array.isArray(res.notifications)) return res;
      } catch (e) {
        console.error('Failed to fetch notifications:', e);
      }
    }
    return { notifications: [], unread_count: 0 };
  }

  async markMesNotificationRead(name = null) {
    if (this.connection.isLive) {
      try {
        return await this.callIslandChillMethod('mark_mes_notification_read', name ? { name } : {});
      } catch (e) {
        console.error('Failed to mark notification read:', e);
      }
    }
    return { ok: false };
  }

  async getSystemTimezone() {
    if (this.connection.isLive) {
      try {
        const tz = await this.callIslandChillMethod('get_system_timezone');
        if (tz && typeof tz === 'string') return tz;
      } catch (e) {
        console.error('Failed to fetch System Timezone:', e);
      }
    }
    return 'Pacific/Fiji';
  }

  // Fetch BOMs (Paginated, optional FG warehouse for stock balance)
  async getBOMs(limit = 100, start = 0, fgWarehouse = '') {
    if (this.connection.isLive) {
      try {
        const res = await this.callIslandChillMethod('get_all_boms_list', { limit, start, fg_warehouse: fgWarehouse });
        return res || [];
      } catch (e) {
        console.error('Failed to fetch BOMs :', e);
        return [];
      }
    }
    return [];
  }

  // Fetch complete BOM document including child tables (items, operations, exploded_items, etc.)
  async getFullBOMDoc(bomId) {
    if (this.connection.isLive && bomId) {
      try {
        const res = await this.callIslandChillMethod('get_full_bom_doc', { bom_id: bomId });
        if (res && (res.name || res.docstatus !== undefined)) {
          return res;
        }
      } catch (e) {
        console.warn(`[FrappeService] Custom get_full_bom_doc unavailable, falling back to frappe.client.get for ${bomId}:`, e);
      }

      // Standard Frappe API fallback: frappe.client.get (guaranteed to be available on all Frappe instances)
      try {
        const baseUrl = this.resolveUrl(this.connection.url);
        const headers = this.attachCsrfHeader({
          Accept: 'application/json',
          'Content-Type': 'application/json'
        });
        const resp = await fetch(`${baseUrl}/api/method/frappe.client.get?doctype=BOM&name=${encodeURIComponent(bomId)}`, {
          method: 'GET',
          headers,
          credentials: 'include'
        });
        if (resp.ok) {
          const json = await resp.json();
          return json.message || json.data || null;
        }
      } catch (e2) {
        console.error(`Failed to fetch BOM doc via frappe.client.get for ${bomId}:`, e2);
      }
    }
    return null;
  }

  // Fetch BOM Details (raw materials and warehouse balances)
  async getBOMDetails(bomId, sourceWarehouse = '', fgWarehouse = '') {
    if (this.connection.isLive) {
      try {
        const res = await this.callIslandChillMethod('get_bom_details_data', {
          bom_id: bomId,
          source_warehouse: sourceWarehouse,
          fg_warehouse: fgWarehouse
        });
        return res || [];
      } catch (e) {
        console.error(`Failed to fetch BOM details for ${bomId}:`, e);
        return [];
      }
    }
    return [];
  }

  // Fetch BOM Full Recipe Details
  async getBOMRecipeFullDetails(bomId, sourceWarehouse = '', fgWarehouse = '') {
    if (this.connection.isLive) {
      try {
        const res = await this.callIslandChillMethod('get_bom_recipe_full_details', {
          bom_id: bomId,
          source_warehouse: sourceWarehouse,
          fg_warehouse: fgWarehouse
        });
        return res || null;
      } catch (e) {
        console.error(`Failed to fetch BOM recipe full details for ${bomId}:`, e);
        return null;
      }
    }
    return null;
  }

  // Fetch Items / Inventory Balances
  async getItems(limit = 0, start = 0, warehouse = null) {
    if (this.connection.isLive) {
      try {
        const params = { limit: limit || 0 };
        if (warehouse && warehouse !== 'all') {
          params.warehouse = warehouse;
        }
        const res = await this.callIslandChillMethod('get_all_inventory_items', params);
        return res || [];
      } catch (e) {
        console.error('Failed to fetch Items :', e);
        return [];
      }
    }
    return [];
  }


  // Fetch Bin quantities for item codes
  async getBinQuantities(itemCodes) {
    if (this.connection.isLive) {
      try {
        const res = await this.callIslandChillMethod('get_bin_quantities', { item_codes: itemCodes });
        return res || [];
      } catch (e) {
        console.error('Failed to fetch Bin quantities :', e);
        return [];
      }
    }
    return [];
  }

  // Fetch Daily Preventative Maintenance Schedules
  async getMaintenanceSchedules(limit = 100, start = 0) {
    if (this.connection.isLive) {
      try {
        const res = await this.callIslandChillMethod('get_maintenance_schedules_list', { limit, start });
        if (res && res.length > 0) {
          return res.map(rec => {
            let checkgrid = {};
            let remarks = {};
            try { checkgrid = JSON.parse(rec.checkgrid || '{}'); } catch { }
            try { remarks = JSON.parse(rec.remarks || '{}'); } catch { }
            return {
              id: rec.name,
              name: rec.name,
              doctype: 'Daily Preventative Maintenance Schedule',
              templateId: rec.template_id || rec.equipment,
              equipment: rec.equipment,
              workOrder: rec.work_order,
              area: rec.area,
              equipmentName: rec.equipment,
              weekNo: rec.week_no,
              fromDate: rec.from_date,
              toDate: rec.to_date,
              operator: rec.operator || rec.sign_of_the_operator,
              supervisor: rec.supervisor || rec.sign_of_supervisor,
              docstatus: rec.docstatus,
              workflow_state: rec.workflow_state,
              status: rec.workflow_state || (rec.docstatus === 1 ? 'Approved' : 'Pending'),
              checkgrid,
              remarks,
              totalChecked: Number(rec.total_checked || 0),
              maxPossible: Number(rec.max_possible || 0),
              timestamp: rec.creation ? rec.creation.replace('T', ' ').substring(0, 19) : ''
            };
          });
        }
        return [];
      } catch (e) {
        console.error('Failed to fetch Daily Preventative Maintenance Schedules :', e);
        return [];
      }
    }
    return null;
  }

  async getWorkOrderMaintenanceChecklists(workOrder) {
    try {
      return await this.callIslandChillMethod('get_work_order_maintenance_checklists', { work_order: workOrder });
    } catch (e) {
      console.error(`Failed to get maintenance checklists for ${workOrder}:`, e);
      throw e;
    }
  }

  async getMaintenanceDashboardStats(workOrder = null) {
    try {
      const params = workOrder ? { work_order: workOrder } : {};
      return await this.callIslandChillMethod('get_maintenance_dashboard_stats', params);
    } catch (e) {
      console.error('Failed to get maintenance dashboard stats:', e);
      return { total_checklists: 0, equipment_monitored: 0, total_task_checks: 0, last_activity: null };
    }
  }

  async getMaintenanceLogHistory(workOrder = null, limit = 50, start = 0) {
    try {
      const params = { limit, start };
      if (workOrder && workOrder !== 'all') params.work_order = workOrder;
      return await this.callIslandChillMethod('get_maintenance_log_history', params);
    } catch (e) {
      console.error('Failed to get maintenance log history:', e);
      return [];
    }
  }

  // Create Daily Preventative Maintenance Schedule
  async createMaintenanceSchedule(scheduleData) {
    if (this.connection.isLive) {
      const checklistItems = (scheduleData.tasks || []).map((task, idx) => {
        const isChecked = !!(scheduleData.checkgrid && scheduleData.checkgrid[idx]);
        const remarkVal = (scheduleData.remarks && scheduleData.remarks[idx]) || '';
        const stdTime = scheduleData.stdTimes && scheduleData.stdTimes[idx] !== undefined
          ? scheduleData.stdTimes[idx]
          : (typeof task.std === 'number' ? task.std : (parseInt(task.std || '0') || 0));
        return {
          description: task.desc || task.description || '',
          standard_time_mins: stdTime,
          pass__fail: isChecked ? 'Pass' : 'Fail',
          completed: isChecked,
          remarks: remarkVal,
        };
      });

      try {
        const resolveEmp = (val) => {
          if (!val) return '';
          const trimmed = String(val).trim();
          if (/^HR-EMP-\d+$/i.test(trimmed) || /^EMP-\d+$/i.test(trimmed)) return trimmed;
          const match = trimmed.match(/\((HR-EMP-\d+|EMP-\d+)\)/i);
          if (match) return match[1].toUpperCase();
          if (/^dipankar/i.test(trimmed)) return 'HR-EMP-00017';
          if (/^admin(istrator)?$/i.test(trimmed)) return 'HR-EMP-00016';
          return '';
        };

        const resolvedOp = resolveEmp(scheduleData.operator) || 'HR-EMP-00017';
        // Supervisor is optional at creation (Stage 1 Draft / Pending Verification)
        const resolvedSup = scheduleData.supervisor ? (resolveEmp(scheduleData.supervisor) || '') : '';

        const res = await this.callIslandChillMethod('create_daily_pm_schedule', {
          equipment: scheduleData.equipment,
          area: scheduleData.area,
          work_order: scheduleData.workOrder || scheduleData.work_order || '',
          operator: resolvedOp,
          supervisor: resolvedSup,
          overall_remarks: scheduleData.overallComments || '',
          maintenance_details: JSON.stringify(checklistItems),
          week_no: scheduleData.weekNo || '',
          from_date: scheduleData.fromDate || new Date().toISOString().slice(0, 10),
          to_date: scheduleData.toDate || new Date().toISOString().slice(0, 10),
          is_incident: scheduleData.is_incident ? 1 : 0,
          incident_severity: scheduleData.incident_severity || 'Medium',
          incident_note: scheduleData.incident_note || ''
        });
        if (res && res.name) {
          return { success: true, name: res.name, linked_incident: res.linked_incident };
        }
        throw new Error(res?.message || 'Failed to create Daily PM Schedule');
      } catch (err) {
        console.error('Failed to create Daily Preventative Maintenance Schedule on ERPNext:', err);
        throw err;
      }
    }
    return { success: true, name: `MAINT-${Date.now().toString().slice(-6)}` };
  }

  // Fetch Maintenance Templates from API method
  async getMaintenanceTemplates(params = {}) {
    if (this.connection.isLive) {
      try {
        const { url } = this.connection;
        const baseUrl = this.resolveUrl(url);
        const headers = {
          'Accept': 'application/json',
          'Content-Type': 'application/json'
        };
        const auth = this.getAuthHeader();
        if (auth) {
          headers['Authorization'] = auth;
        } else {
          const csrfToken =
            window.csrf_token ||
            window.frappe?.csrf_token ||
            document.querySelector('meta[name="csrf-token"]')?.getAttribute('content');

          if (csrfToken) {
            headers['X-Frappe-CSRF-Token'] = csrfToken;
            headers['X-CSRF-Token'] = csrfToken;
          }
        }

        const queryParams = new URLSearchParams();
        if (params.production_line) queryParams.append('production_line', params.production_line);
        if (params.work_order) queryParams.append('work_order', params.work_order);
        const qs = queryParams.toString() ? `?${queryParams.toString()}` : '';

        const response = await fetch(`${baseUrl}/api/method/islandchill.api.maintenance_template.get_maintenance_templates${qs}`, {
          method: 'GET',
          headers,
          credentials: 'include'
        });

        if (!response.ok) {
          let message = `Failed to fetch maintenance templates: ${response.statusText}`;
          try {
            const errData = await response.json();
            message = errData.exception || errData.message || errData._server_messages || message;
          } catch { }
          throw new Error(this.cleanFrappeError(message));
        }

        const res = await response.json();
        return res.message || res;
      } catch (e) {
        console.error('Failed to fetch Maintenance Templates :', e);
        throw e;
      }
    }
    return null;
  }

  // Fetch Job Cards for a Work Order
  async getJobCardsForWorkOrder(workOrderId) {
    if (this.connection.isLive) {
      try {
        const res = await this.fetchERP('Job Card', {
          fields: ['name', 'operation', 'workstation', 'status', 'remarks', 'for_quantity', 'total_completed_qty', 'is_paused'],
          filters: [
            ['work_order', '=', workOrderId]
          ],
          limit: 100
        });

        if (res && res.length > 0) {
          return await Promise.all(res.map(async (jc) => {
            // Keep ERPNext Job Card status names in the frontend.
            // ERPNext valid statuses include: Open, Work In Progress, Material Transferred, On Hold, Submitted, Cancelled, Completed.
            let appStatus = jc.status || 'Open';
            if (appStatus === 'Work in Progress') appStatus = 'Work In Progress';

            let remarksList = [];
            try {
              const comments = await this.getJobCardComments(jc.name);
              remarksList = (comments || []).map((c) => ({
                timestamp: c.timestamp || (c.creation ? String(c.creation).replace('T', ' ').substring(0, 19) : ''),
                operator: c.operator || c.owner || 'ERPNext User',
                text: this.cleanFrappeError(c.text || c.content || '')
              })).filter(r => r.text);
            } catch (commentErr) {
              console.warn(`Failed to load comments for Job Card ${jc.name}:`, commentErr);
            }

            if (remarksList.length === 0 && jc.remarks) {
              remarksList = [{ timestamp: '', operator: 'System', text: jc.remarks }];
            }

            return {
              id: jc.name,
              operation: jc.operation,
              station: jc.workstation,
              status: appStatus,
              operator: '',
              remarks: jc.remarks || '',
              forQuantity: Number(jc.for_quantity || 0),
              totalCompletedQty: Number(jc.total_completed_qty || 0),
              is_paused: jc.is_paused || 0,
              remarksList
            };
          }));
        }
      } catch (e) {
        console.error(`Failed to fetch Job Cards for Work Order ${workOrderId}:`, e);
      }
    }
    return null;
  }

  // Fetch Sales Invoices
  async getSalesInvoices(limit = 20, start = 0) {
    if (this.connection.isLive) {
      try {
        const res = await this.fetchERP('Sales Invoice', {
          fields: ['name', 'customer', 'posting_date', 'posting_time', 'due_date', 'grand_total', 'status', 'docstatus'],
          limit,
          start,
          order_by: 'creation desc'
        });
        return res || [];
      } catch (e) {
        console.error('Failed to fetch Sales Invoices :', e);
        throw e;
      }
    }
    // Mock Sales Invoices
    const mockInvoices = [
      { name: 'ACC-SINV-2026-00001', customer: 'Fiji Retailers Ltd', posting_date: '2026-06-01', posting_time: '10:30:00', due_date: '2026-07-01', grand_total: 1250.00, status: 'Unpaid', docstatus: 1 },
      { name: 'ACC-SINV-2026-00002', customer: 'Suva Distributors', posting_date: '2026-06-02', posting_time: '11:15:00', due_date: '2026-07-02', grand_total: 3400.50, status: 'Paid', docstatus: 1 },
      { name: 'ACC-SINV-2026-00003', customer: 'Island Resort Group', posting_date: '2026-06-03', posting_time: '14:20:00', due_date: '2026-07-03', grand_total: 980.00, status: 'Draft', docstatus: 0 },
      { name: 'ACC-SINV-2026-00004', customer: 'Nadi Supermarket', posting_date: '2026-06-04', posting_time: '09:00:00', due_date: '2026-07-04', grand_total: 5120.00, status: 'Unpaid', docstatus: 1 }
    ];
    return mockInvoices.slice(start, start + limit);
  }

  // Fetch Sales Invoice Details
  async getSalesInvoiceDetails(invoiceId) {
    if (this.connection.isLive) {
      try {
        const res = await this.makeRequest('GET', 'Sales Invoice', invoiceId);
        return res?.data;
      } catch (e) {
        console.error(`Failed to fetch Sales Invoice ${invoiceId}:`, e);
        throw e;
      }
    }
    // Mock invoice details
    return {
      name: invoiceId,
      customer: invoiceId.endsWith('01') ? 'Fiji Retailers Ltd' : invoiceId.endsWith('02') ? 'Suva Distributors' : invoiceId.endsWith('03') ? 'Island Resort Group' : 'Nadi Supermarket',
      posting_date: '2026-06-01',
      posting_time: '10:30:00',
      due_date: '2026-07-01',
      grand_total: 1250.00,
      net_total: 1100.00,
      total_taxes_and_charges: 150.00,
      status: 'Unpaid',
      docstatus: 1,
      items: [
        { item_code: 'IC-500ML-PET', item_name: 'Island Chill 500ml PET', qty: 50, rate: 12.00, amount: 600.00, warehouse: 'Finished Goods - CWFL' },
        { item_code: 'IC-1L-PET', item_name: 'Island Chill 1L PET', qty: 25, rate: 20.00, amount: 500.00, warehouse: 'Finished Goods - CWFL' }
      ]
    };
  }

  // Create Sales Invoice
  async createSalesInvoice(invoiceData) {
    if (this.connection.isLive) {
      try {
        const defaultWh = invoiceData.defaultWarehouse || invoiceData.set_warehouse || 'Finished Goods - CWFPL';
        const payload = {
          customer: invoiceData.customer,
          posting_date: invoiceData.postingDate,
          due_date: invoiceData.dueDate || invoiceData.postingDate,
          company: invoiceData.company || this.connection.defaultCompany || 'Carpenters Waters (Fiji) PTE Limited',
          docstatus: invoiceData.docstatus || 1, // 0 for Draft, 1 for Submitted
          selling_price_list: invoiceData.sellingPriceList || invoiceData.priceList || 'Standard Selling',
          taxes_and_charges: invoiceData.taxesAndCharges || invoiceData.taxTemplate || undefined,
          update_stock: invoiceData.updateStock ? 1 : 0,
          set_warehouse: defaultWh,
          items: invoiceData.items.map(item => ({
            item_code: item.code || item.item_code,
            qty: Number(item.qty),
            rate: Number(item.rate),
            warehouse: item.warehouse || defaultWh
          }))
        };
        const response = await this.makeRequest('POST', 'Sales Invoice', '', payload);
        return { success: true, name: response.data.name };
      } catch (e) {
        console.error('Failed to create Sales Invoice on ERPNext:', e);
        throw e;
      }
    }
    return { success: true, name: `ACC-SINV-2026-${Date.now().toString().slice(-5)}` };
  }

  // Amend/Update Sales Invoice
  async amendSalesInvoice(invoiceId, invoiceData) {
    if (this.connection.isLive) {
      try {
        // In ERPNext, to amend a submitted document, you cancel the old one and create a new amended one.
        // For simplicity, we perform a standard PUT if updating a Draft, or simulate cancellation/amendment
        const defaultWh = invoiceData.defaultWarehouse || invoiceData.set_warehouse || 'Finished Goods - CWFPL';
        const payload = {
          customer: invoiceData.customer,
          posting_date: invoiceData.postingDate,
          due_date: invoiceData.dueDate,
          selling_price_list: invoiceData.sellingPriceList || invoiceData.priceList || 'Standard Selling',
          taxes_and_charges: invoiceData.taxesAndCharges || invoiceData.taxTemplate || undefined,
          update_stock: invoiceData.updateStock ? 1 : 0,
          set_warehouse: defaultWh,
          items: invoiceData.items.map(item => ({
            item_code: item.code || item.item_code,
            qty: Number(item.qty),
            rate: Number(item.rate),
            warehouse: item.warehouse || defaultWh
          }))
        };
        const response = await this.makeRequest('PUT', 'Sales Invoice', invoiceId, payload);
        return { success: true, name: response.data.name };
      } catch (e) {
        console.error(`Failed to amend Sales Invoice ${invoiceId}:`, e);
        throw e;
      }
    }
    return { success: true, name: invoiceId };
  }

  // Fetch Delivery Notes
  async getDeliveryNotes(limit = 20, start = 0) {
    if (this.connection.isLive) {
      try {
        const res = await this.fetchERP('Delivery Note', {
          fields: ['name', 'customer', 'posting_date', 'posting_time', 'grand_total', 'status', 'docstatus'],
          limit,
          start,
          order_by: 'creation desc'
        });
        return res || [];
      } catch (e) {
        console.error('Failed to fetch Delivery Notes :', e);
        throw e;
      }
    }
    // Mock Delivery Notes
    const mockNotes = [
      { name: 'MAT-DN-2026-00001', customer: 'Fiji Retailers Ltd', posting_date: '2026-06-01', posting_time: '10:30:00', grand_total: 1100.00, status: 'To Bill', docstatus: 1 },
      { name: 'MAT-DN-2026-00002', customer: 'Suva Distributors', posting_date: '2026-06-02', posting_time: '11:15:00', grand_total: 3000.00, status: 'Completed', docstatus: 1 },
      { name: 'MAT-DN-2026-00003', customer: 'Island Resort Group', posting_date: '2026-06-03', posting_time: '14:20:00', grand_total: 800.00, status: 'Draft', docstatus: 0 }
    ];
    return mockNotes.slice(start, start + limit);
  }

  // Fetch Delivery Note Details
  async getDeliveryNoteDetails(noteId) {
    if (this.connection.isLive) {
      try {
        const res = await this.makeRequest('GET', 'Delivery Note', noteId);
        return res?.data;
      } catch (e) {
        console.error(`Failed to fetch Delivery Note ${noteId}:`, e);
        throw e;
      }
    }
    // Mock Delivery Note details
    return {
      name: noteId,
      customer: noteId.endsWith('01') ? 'Fiji Retailers Ltd' : noteId.endsWith('02') ? 'Suva Distributors' : 'Island Resort Group',
      posting_date: '2026-06-01',
      posting_time: '10:30:00',
      grand_total: 1100.00,
      status: 'To Bill',
      docstatus: 1,
      items: [
        { item_code: 'IC-500ML-PET', item_name: 'Island Chill 500ml PET', qty: 50, rate: 12.00, amount: 600.00, warehouse: 'Finished Goods - CWFL' },
        { item_code: 'IC-1L-PET', item_name: 'Island Chill 1L PET', qty: 25, rate: 20.00, amount: 500.00, warehouse: 'Finished Goods - CWFL' }
      ]
    };
  }

  // Create Delivery Note
  async createDeliveryNote(noteData) {
    if (this.connection.isLive) {
      try {
        const payload = {
          customer: noteData.customer,
          posting_date: noteData.postingDate,
          company: noteData.company || this.connection.defaultCompany || 'Carpenters Waters (Fiji) PTE Limited',
          docstatus: noteData.docstatus || 1,
          items: noteData.items.map(item => ({
            item_code: item.code,
            qty: Number(item.qty),
            rate: Number(item.rate),
            warehouse: item.warehouse || "Finished Goods - AD"
          }))
        };
        const response = await this.makeRequest('POST', 'Delivery Note', '', payload);
        return { success: true, name: response.data.name };
      } catch (e) {
        console.error('Failed to create Delivery Note on ERPNext:', e);
        throw e;
      }
    }
    return { success: true, name: `MAT-DN-2026-${Date.now().toString().slice(-5)}` };
  }

  // Amend/Update Delivery Note
  async amendDeliveryNote(noteId, noteData) {
    if (this.connection.isLive) {
      try {
        const payload = {
          customer: noteData.customer,
          posting_date: noteData.postingDate,
          items: noteData.items.map(item => ({
            item_code: item.code,
            qty: Number(item.qty),
            rate: Number(item.rate),
            warehouse: item.warehouse || "Finished Goods - AD"
          }))
        };
        const response = await this.makeRequest('PUT', 'Delivery Note', noteId, payload);
        return { success: true, name: response.data.name };
      } catch (e) {
        console.error(`Failed to amend Delivery Note ${noteId}:`, e);
        throw e;
      }
    }
    return { success: true, name: noteId };
  }

  // Fetch Customers for autocomplete
  async getCustomers(searchQuery = '', limit = 50) {
    if (this.connection.isLive) {
      try {
        const filters = searchQuery ? [['customer_name', 'like', `%${searchQuery}%`]] : undefined;
        const res = await this.fetchERP('Customer', {
          fields: ['name', 'customer_name'],
          filters,
          limit
        });
        return res || [];
      } catch (e) {
        console.error('Failed to fetch Customers :', e);
        return [];
      }
    }
    // Mock Customers
    const mockCustomers = [
      { name: 'CUST-00001', customer_name: 'Fiji Retailers Ltd' },
      { name: 'CUST-00002', customer_name: 'Suva Distributors' },
      { name: 'CUST-00003', customer_name: 'Island Resort Group' },
      { name: 'CUST-00004', customer_name: 'Nadi Supermarket' },
      { name: 'CUST-00005', customer_name: 'MH Supermarkets Fiji' }
    ];
    if (searchQuery) {
      return mockCustomers.filter(c => c.customer_name.toLowerCase().includes(searchQuery.toLowerCase()));
    }
    return mockCustomers;
  }

  // Fetch Items for child table autocomplete lookup
  async getItemsSearch(searchQuery = '', limit = 50) {
    if (this.connection.isLive) {
      try {
        const filters = searchQuery ? [
          ['item_code', 'like', `%${searchQuery}%`]
        ] : undefined;
        const res = await this.fetchERP('Item', {
          fields: ['name', 'item_code', 'item_name', 'stock_uom'],
          filters,
          limit
        });
        return res ? res.map(i => ({ code: i.item_code, name: i.item_name, unit: i.stock_uom })) : [];
      } catch (e) {
        console.error('Failed to fetch Items search :', e);
        return [];
      }
    }
    const mockItems = [
      { code: 'IC-500ML-PET', name: 'Island Chill 500ml PET', unit: 'Box' },
      { code: 'IC-1L-PET', name: 'Island Chill 1L PET', unit: 'Box' },
      { code: 'RUM-COLA-500', name: 'RUM Cola 500ml Can', unit: 'Box' },
      { code: 'RUM-COLA-330', name: 'RUM Cola 330ml Can', unit: 'Box' }
    ];
    if (searchQuery) {
      return mockItems.filter(i => i.name.toLowerCase().includes(searchQuery.toLowerCase()) || i.code.toLowerCase().includes(searchQuery.toLowerCase()));
    }
    return mockItems;
  }

  // Fetch Item Price list rate
  async getItemPrice(itemCode) {
    if (this.connection.isLive) {
      try {
        const res = await this.fetchERP('Item Price', {
          fields: ['price_list_rate'],
          filters: [
            ['item_code', '=', itemCode],
            ['price_list', '=', 'Standard Selling']
          ],
          limit: 1
        });
        if (res && res.length > 0) {
          return Number(res[0].price_list_rate || 0);
        }
      } catch (e) {
        console.warn(`Failed to fetch price list rate for ${itemCode} :`, e);
      }
    }
    // Mock prices
    const prices = {
      'IC-500ML-PET': 12.00,
      'IC-1L-PET': 20.00,
      'RUM-COLA-500': 15.50,
      'RUM-COLA-330': 11.20
    };
    return prices[itemCode] || 10.00;
  }

  // Fetch Warehouses for autocomplete lookup
  async getWarehouses(searchQuery = '', company = '', limit = 50) {
    if (this.connection.isLive) {
      try {
        const res = await this.callIslandChillMethod('get_warehouses_list', { company });
        let warehouses = (res || []).filter(w => !w.is_group || w.is_group === 0 || w.is_group === '0');
        if (searchQuery && warehouses.length > 0) {
          const q = searchQuery.toLowerCase();
          warehouses = warehouses.filter(w => (w.warehouse_name || w.name || '').toLowerCase().includes(q));
        }
        return warehouses;
      } catch (e) {
        console.error('Failed to fetch Warehouses :', e);
        return [];
      }
    }
    // Mock Warehouses
    const mockWarehouses = [
      { name: 'Stores - CWFPL', warehouse_name: 'Stores', clean_name: 'Stores', company: 'Carpenters Waters (Fiji) PTE Limited', has_stock: true, item_count: 20 },
      { name: 'Finished Goods - CWFPL', warehouse_name: 'Finished Goods', clean_name: 'Finished Goods', company: 'Carpenters Waters (Fiji) PTE Limited', has_stock: true, item_count: 2 },
      { name: 'Work In Progress - CWFPL', warehouse_name: 'Work In Progress', clean_name: 'Work In Progress', company: 'Carpenters Waters (Fiji) PTE Limited', has_stock: true, item_count: 13 },
      { name: 'Extra Goods Warehouse - CWFPL', warehouse_name: 'Extra Goods Warehouse', clean_name: 'Extra Goods', company: 'Carpenters Waters (Fiji) PTE Limited', has_stock: true, item_count: 1 }
    ];
    let filtered = mockWarehouses;
    if (company) {
      filtered = filtered.filter(w => w.company === company);
    }
    if (searchQuery) {
      filtered = filtered.filter(w => w.warehouse_name.toLowerCase().includes(searchQuery.toLowerCase()));
    }
    return filtered;
  }

  // Create custom Cleaning and Sanitation log record
  async createCleaningSanitationRecord(doctype, data) {
    return this.saveDocRecord(doctype, data);
  }

  // Create Standard Form 17 For First Aid record
  async createFirstAidRecord(data) {
    return this.saveDocRecord('Standard Form 17 For First Aid', data);
  }

  // Create Enviromental Swab Test record
  async createSwabTestRecord(data) {
    return this.saveDocRecord('Enviromental Swab Test', data);
  }

  // Create Induction record
  async createInductionRecord(data) {
    return this.saveDocRecord('Induction', data);
  }

  // Create Injury Report record
  async createInjuryRecord(data) {
    return this.saveDocRecord('Injury Report', data);
  }

  // Create Accident and Disease Notification Report record
  async createAccidentDiseaseReport(data) {
    return this.saveDocRecord('Accident and Disease Notification Report', data);
  }

  // Generic save document record with RPC ignore_permissions & submittable safety
  async saveDocRecord(doctype, data) {
    if (!this.connection.isLive) return { success: true, name: `LOCAL-${Date.now().toString().slice(-6)}` };

    const payload = { ...data };
    delete payload.docstatus;

    // Helper to sanitize employee names or parenthesized link values like "John Doe (HR-EMP-00015)" -> "HR-EMP-00015"
    const sanitizeVal = (val) => {
      if (!val || typeof val !== 'string') return val;
      const trimmed = val.trim();
      const parenMatch = trimmed.match(/\(([^)]+)\)$/);
      if (parenMatch && parenMatch[1]) return parenMatch[1].trim();
      return trimmed;
    };

    // Clean top-level and child row values
    Object.keys(payload).forEach(key => {
      if (typeof payload[key] === 'string') {
        payload[key] = sanitizeVal(payload[key]);
      } else if (Array.isArray(payload[key])) {
        payload[key] = payload[key].map(row => {
          if (row && typeof row === 'object') {
            const cleanedRow = { ...row };
            Object.keys(cleanedRow).forEach(rk => {
              if (typeof cleanedRow[rk] === 'string') {
                cleanedRow[rk] = sanitizeVal(cleanedRow[rk]);
              }
            });
            return cleanedRow;
          }
          return row;
        });
      }
    });

    // Helper for sample link prefix fallback (e.g. "Silver Ion Water" -> "Sample: Silver Ion Water")
    const fixSampleLinkPrefixes = (p) => {
      const copy = JSON.parse(JSON.stringify(p));
      Object.keys(copy).forEach(k => {
        if (Array.isArray(copy[k])) {
          copy[k] = copy[k].map(row => {
            if (row && typeof row === 'object') {
              const r = { ...row };
              ['sample', 'sample_source', 'sample_point', 'sample_name', 'water_sample'].forEach(sf => {
                if (r[sf] && typeof r[sf] === 'string' && !r[sf].startsWith('Sample: ')) {
                  r[sf] = `Sample: ${r[sf]}`;
                }
              });
              return r;
            }
            return row;
          });
        }
      });
      return copy;
    };

    // 1. Try server RPC method (runs with ignore_permissions=True on backend)
    try {
      const res = await this.callIslandChillMethod('create_cleaning_sanitation_log', {
        doctype,
        payload
      });
      if (res && (res.name || res.doc)) {
        return {
          success: true,
          name: res.name || (res.doc ? res.doc.name : `REC-${Date.now().toString().slice(-6)}`),
          linked_incident: res.incident_name || res.linked_incident
        };
      }
    } catch (rpcErr) {
      console.warn(`RPC create_cleaning_sanitation_log for "${doctype}" failed, trying with sample link fix or REST:`, rpcErr);
      const rpcMsg = String(rpcErr.message || rpcErr);
      if (rpcMsg.includes('Could not find') || rpcMsg.includes('LinkValidationError')) {
        try {
          const fixedPayload = fixSampleLinkPrefixes(payload);
          const res2 = await this.callIslandChillMethod('create_cleaning_sanitation_log', { doctype, payload: fixedPayload });
          if (res2 && (res2.name || res2.doc)) {
            return {
              success: true,
              name: res2.name || (res2.doc ? res2.doc.name : `REC-${Date.now().toString().slice(-6)}`),
              linked_incident: res2.incident_name || res2.linked_incident
            };
          }
        } catch (eFix) {
          console.warn('RPC sample link fix retry failed:', eFix);
        }
      }
    }

    // 2. Fallback: REST POST as regular record
    try {
      const response = await this.makeRequest('POST', doctype, '', payload);
      return { success: true, name: response?.data?.name || response?.name || response?.id };
    } catch (e) {
      console.warn(`Standard POST for "${doctype}" failed, attempting retry or docstatus:1:`, e);
      const errMsg = String(e.message || e);
      if (errMsg.includes('Could not find') || errMsg.includes('LinkValidationError')) {
        try {
          const fixedPayload = fixSampleLinkPrefixes(payload);
          const responseFixed = await this.makeRequest('POST', doctype, '', fixedPayload);
          return { success: true, name: responseFixed?.data?.name || responseFixed?.name || responseFixed?.id };
        } catch (eFixed) {
          console.warn('REST POST sample link fix retry failed:', eFixed);
        }
      }

      try {
        const response2 = await this.makeRequest('POST', doctype, '', { ...payload, docstatus: 1 });
        return { success: true, name: response2?.data?.name || response2?.name || response2?.id };
      } catch (e2) {
        console.error(`Failed to save "${doctype}" :`, e2);
        throw e;
      }
    }
  }

  // Create Microbiological Analysis of Primary Raw Materials record
  async createRawMaterialsMicroRecord(data) {
    return this.saveDocRecord('Microbiological Analysis of Primary Raw Materials', data);
  }

  // Fetch Incubator Test Type records
  async getIncubatorTestTypes() {
    if (this.connection.isLive) {
      try {
        const res = await this.fetchERP('Incubator Test Type', {
          fields: ['test_type'],
          limit: 100
        });
        return res || [];
      } catch (e) {
        console.error('Failed to fetch Incubator Test Type :', e);
        return [];
      }
    }
    // Return static mock data in offline simulation
    return [
      { test_type: 'PET Preforms (Raw)' },
      { test_type: 'HDPE Closures (Raw)' },
      { test_type: 'BIB Inner Bag / Film (Raw)' }
    ];
  }

  // Create Chemical Test record
  async createChemicalTestRecord(data) {
    return this.saveDocRecord('Chemical Test', data);
  }

  // Fetch Sample List records
  async getSampleList() {
    if (this.connection.isLive) {
      try {
        const res = await this.fetchERP('Sample List', {
          fields: ['name', 'sample'],
          limit: 100
        });
        return res || [];
      } catch (e) {
        console.error('Failed to fetch Sample List :', e);
        return [];
      }
    }
    // Return static mock data in offline simulation
    return [
      { name: 'Silver Ion Water', sample_name: 'Silver Ion Water' },
      { name: 'BH (Bore Hole) Water', sample_name: 'BH (Bore Hole) Water' },
      { name: '0.45um Filter Water', sample_name: '0.45um Filter Water' }
    ];
  }

  // Create Microbiological Analysis Raw and Product Water record
  async createWaterMicroRecord(data) {
    return this.saveDocRecord('Microbiologiocal Analysis Raw and Product Water', data);
  }

  // Fetch Taste Result Time records
  async getTasteResultTimes() {
    if (this.connection.isLive) {
      try {
        const res = await this.fetchERP('Taste Result Time', {
          fields: ['name'],
          limit: 100
        });
        return res || [];
      } catch (e) {
        console.error('Failed to fetch Taste Result Time :', e);
        return [];
      }
    }
    return [{ name: '4h' }, { name: '36h' }, { name: '72h' }];
  }

  // Fetch Visual Inspection Day records
  async getVisualInspectionDays() {
    if (this.connection.isLive) {
      try {
        const res = await this.fetchERP('Visual Inspection Day', {
          fields: ['name'],
          limit: 100
        });
        return res || [];
      } catch (e) {
        console.error('Failed to fetch Visual Inspection Day :', e);
        return [];
      }
    }
    return [{ name: '5d' }, { name: '10d' }, { name: '30d' }];
  }

  // Create Taste Test and Visual Inspection record
  async createTasteVisualRecord(data) {
    return this.saveDocRecord('Taste Test and Visual Inspection', data);
  }

  async createSilverPhotometerRecord(data) {
    return this.saveDocRecord('Silver Photometer Log', data);
  }

  // Create Bourbon Whiskey And Cola Product Tank Record
  async createBourbonColaRecord(data) {
    return this.saveDocRecord('Bourbon Whiskey And Cola Product Tank Record', data);
  }

  // Create Gold Stone Rum And Cola Record
  async createGoldStoneRumColaRecord(data) {
    return this.saveDocRecord('Gold Stone Rum and Cola', data);
  }

  // Create Daily Production And Handover Record
  async createHandoverRecord(data) {
    return this.saveDocRecord('Daily Production And Handover Record', data);
  }

  // Create Weight Check Record
  async createWeightCheckRecord(data) {
    return this.saveDocRecord('For Weight Check Checklist', data);
  }

  // Create Microbiological Analysis record (Form 83)
  async createMicrobiologicalAnalysisRecord(data) {
    return this.saveDocRecord('Microbiological Analysis', data);
  }

  // Create Sanitation Record (Form 84)
  async createSanitationRecord(data) {
    return this.saveDocRecord('Sanitation Record', data);
  }

  // Create Seam Checklist Form record (Form 104)
  async createSeamChecklistRecord(data) {
    return this.saveDocRecord('Seam Checklist Form', data);
  }

  // Create Outside Perimeter Cleaning record (Form 46)
  async createOutsidePerimeterCleaningRecord(data) {
    return this.saveDocRecord('Outside Perimeter Cleaning', data);
  }

  // Create Monitoring record (Form 34)
  async createMonitoringRecord(data) {
    return this.saveDocRecord('Monitoring', data);
  }

  // Create Production Record (Form 100)
  async createProductionRecord(data) {
    return this.saveDocRecord('Production Record', data);
  }

  // Create Mock Product Recall record (Form 69)
  async createMockProductRecall(data) {
    return this.saveDocRecord('Mock Product Recall', data);
  }

  // Create Recall Review record (Form 70)
  async createRecallReview(data) {
    return this.saveDocRecord('Recall Review', data);
  }

  // Create Hourly Weight Check Form record (Form 107)
  async createHourlyWeightCheck(data) {
    return this.saveDocRecord('Hourly Weight Check Form', data);
  }

  // Create Weight Check record (Form 88 Dynamic)
  async createWeightCheckDynamic(data) {
    return this.saveDocRecord('Weight Check', data);
  }



  // Create Machine Breakdown Record
  async createBreakdownRecord(data) {
    if (this.connection.isLive) {
      try {
        const res = await this.callIslandChillMethod('create_cleaning_sanitation_log', {
          doctype: 'Machine Breakdown',
          payload: { ...data, docstatus: 1 }
        });
        if (res && (res.name || res.doc)) {
          return {
            success: true,
            name: res.name || (res.doc ? res.doc.name : `MB-${Date.now().toString().slice(-6)}`),
            linked_incident: res.incident_name || res.linked_incident
          };
        }
      } catch (e) {
        console.warn('RPC create_cleaning_sanitation_log failed for Machine Breakdown, falling back to makeRequest:', e);
        try {
          const response = await this.makeRequest('POST', 'Machine Breakdown', '', {
            ...data,
            docstatus: 1
          });
          return { success: true, name: response.data.name };
        } catch (err2) {
          console.error('Failed to create Machine Breakdown record on ERPNext:', err2);
          throw err2;
        }
      }
    }
    return { success: true, name: `MAINT-SOP002-${Date.now().toString().slice(-6)}` };
  }

  // Fetch Toilet Cleaning purpose records
  async getToiletCleaningPurposes() {
    if (this.connection.isLive) {
      try {
        const res = await this.fetchERP('Toilet Cleaning purpose', {
          fields: ['name'],
          limit: 100
        });
        return res || [];
      } catch (e) {
        console.error('Failed to fetch Toilet Cleaning purpose :', e);
        return [];
      }
    }
    return [{ name: 'Regular cleaning' }];
  }

  // Create custom Cleaning and Sanitation log record via RPC ignore_permissions
  async createCleaningSanitationRecord(doctype, data) {
    return this.saveDocRecord(doctype, data);
  }

  // Create Toilet Cleaning purpose record
  async createToiletCleaningPurpose(data) {
    return this.createCleaningSanitationRecord('Toilet Cleaning purpose', data);
  }

  // Create Cleaning of Toilets record
  async createToiletCleaningRecord(data) {
    return this.createCleaningSanitationRecord('Cleaning of Toilets', data);
  }

  // Fetch Dining Room Cleaning Purpose records
  async getDiningRoomCleaningPurposes() {
    if (this.connection.isLive) {
      try {
        const res = await this.fetchERP('Dining Room Cleaning Purpose', {
          fields: ['name'],
          limit: 100
        });
        return res || [];
      } catch (e) {
        console.error('Failed to fetch Dining Room Cleaning Purpose :', e);
        return [];
      }
    }
    return [{ name: 'Regular cleaning' }];
  }

  // Create Dining Room Cleaning Purpose record
  async createDiningRoomCleaningPurpose(data) {
    return this.createCleaningSanitationRecord('Dining Room Cleaning Purpose', data);
  }

  // Create Cleaning of Dining Room record
  async createDiningRoomCleaningRecord(data) {
    return this.createCleaningSanitationRecord('Cleaning of Dining Room', data);
  }

  // Fetch Factory Floor Cleaning Purpose records
  async getFactoryFloorCleaningPurposes() {
    if (this.connection.isLive) {
      try {
        const res = await this.fetchERP('Factory Floor Cleaning Purpose', {
          fields: ['name'],
          limit: 100
        });
        return res || [];
      } catch (e) {
        console.error('Failed to fetch Factory Floor Cleaning Purpose :', e);
        return [];
      }
    }
    return [{ name: 'Regular cleaning' }];
  }

  // Create Factory Floor Cleaning Purpose record
  async createFactoryFloorCleaningPurpose(data) {
    return this.createCleaningSanitationRecord('Factory Floor Cleaning Purpose', data);
  }

  // Create Factory Floor cleaning record
  async createFactoryFloorCleaningRecord(data) {
    return this.createCleaningSanitationRecord('Factory Floor', data);
  }

  // Fetch Lab and Office Cleaning Purpose records
  async getLabOfficeCleaningPurposes() {
    if (this.connection.isLive) {
      try {
        const res = await this.fetchERP('Lab and Office Cleaning Purpose', {
          fields: ['name'],
          limit: 100
        });
        return res || [];
      } catch (e) {
        console.error('Failed to fetch Lab and Office Cleaning Purpose :', e);
        return [];
      }
    }
    return [{ name: 'Regular cleaning' }];
  }

  // Create Lab and Office Cleaning Purpose record
  async createLabOfficeCleaningPurpose(data) {
    return this.createCleaningSanitationRecord('Lab and Office Cleaning Purpose', data);
  }

  // Create Cleaning of Lab and Office record
  async createLabOfficeCleaningRecord(data) {
    return this.createCleaningSanitationRecord('Cleaning of Lab and Office', data);
  }

  // Create Incubator Temperature Record
  async createIncubatorTemperatureRecord(data) {
    return this.saveDocRecord('Incubator Temperature Record', data);
  }

  // Fetch Equipment List records
  // Fetch Equipment List records
async getEquipmentList(params = {}) {
  if (this.connection.isLive) {
    try {
      const res = await this.fetchERP('Equipment List', {
        fields: params.fields || ['name'],
        filters: params.filters || {},
        limit: params.limit || 100
      });

      return res || [];
    } catch (e) {
      console.error('Failed to fetch Equipment List :', e);
      return [];
    }
  }

  return [
    { name: 'Syrup Tank', show_on_app: 1 },
    { name: 'Filling Valves', show_on_app: 1 },
    { name: 'Capping Machine', show_on_app: 0 },
    { name: 'Pipes', show_on_app: 1 },
    { name: 'Bottle Conveyor', show_on_app: 0 }
  ];
}
  // async getEquipmentList() {
  //   if (this.connection.isLive) {
  //     try {
  //       const res = await this.fetchERP('Equipment List', {
  //         fields: ['name'],
  //         limit: 100
  //       });
  //       return res || [];
  //     } catch (e) {
  //       console.error('Failed to fetch Equipment List :', e);
  //       return [];
  //     }
  //   }
  //   return [
  //     { name: 'Syrup Tank' },
  //     { name: 'Filling Valves' },
  //     { name: 'Capping Machine' },
  //     { name: 'Pipes' },
  //     { name: 'Bottle Conveyor' }
  //   ];
  // }

  // Fetch Chemical Test records
  async getChemicalTests() {
    if (this.connection.isLive) {
      try {
        const res = await this.fetchERP('Chemical Test', {
          fields: ['name'],
          limit: 100
        });
        return res || [];
      } catch (e) {
        console.error('Failed to fetch Chemical Test :', e);
        return [];
      }
    }
    return [{ name: 'CHEM-00001' }];
  }

  // Fetch CIP Chemical records
  async getCipChemicals() {
    if (this.connection.isLive) {
      try {
        const res = await this.fetchERP('CIP Chemical', {
          fields: ['name', 'chemical_name'],
          limit: 100
        });
        return res || [];
      } catch (e) {
        console.error('Failed to fetch CIP Chemical :', e);
        return [];
      }
    }
    return [
      { name: 'Chlorine Solution (XY-12)', chemical_name: 'Chlorine Solution (XY-12)' },
      { name: 'Caustic Soda (Sodium Hydroxide)', chemical_name: 'Caustic Soda (Sodium Hydroxide)' },
      { name: 'Acid Sanitizer (Peracetic Acid)', chemical_name: 'Acid Sanitizer (Peracetic Acid)' },
      { name: 'Hot Water Flushing (CIP)', chemical_name: 'Hot Water Flushing (CIP)' }
    ];
  }


  // Create Balance Check or Callibration record
  async createBalanceCheckRecord(data) {
    return this.createCleaningSanitationRecord('Balance Check or Callibration', data);
  }

  // Create Equipment Sanitation & CIP record
  async createEquipmentSanitationCIP(data) {
    return this.createCleaningSanitationRecord('equipment sanitation and cip', data);
  }

  // Fetch past logs for custom Cleaning and Sanitation DocTypes
  async getCleaningSanitationRecords(doctype, limit = 50, start = 0) {
    if (this.connection.isLive) {
      try {
        const res = await this.fetchERP(doctype, {
          fields: ['*'],
          limit,
          start,
          order_by: 'creation desc'
        });
        return res || [];
      } catch (e) {
        console.error(`Failed to fetch ${doctype} :`, e);
        throw e;
      }
    }
    return null;
  }

  // Fetch Cleaning and Sanitation Form records
  async getCleaningAndSanitationForm(limit = 50, start = 0) {
    if (this.connection.isLive) {
      try {
        const res = await this.fetchERP('Cleaning and Sanitation Form', {
          fields: ['*'],
          limit,
          start,
          order_by: 'creation desc'
        });
        return res || [];
      } catch (e) {
        console.error('Failed to fetch Cleaning and Sanitation Form :', e);
        throw e;
      }
    }
    return [];
  }

  // Fetch DocType meta field definitions (including Custom Fields like is_incident)
  async getDocTypeMeta(doctype) {
    if (this.connection.isLive) {
      // 1. Try IslandChill RPC which loads full schema with Custom Fields
      try {
        const res = await this.callIslandChillMethod('get_doctype_meta', { doctype });
        if (res && res.fields && res.fields.length > 0) {
          return res;
        }
      } catch (rpcErr) {
        console.warn(`RPC get_doctype_meta for "${doctype}" failed, trying REST fallback:`, rpcErr);
      }

      // 2. Fallback: REST DocType resource
      try {
        const res = await this.makeRequest('GET', 'DocType', doctype);
        return res?.data || null;
      } catch (e) {
        console.error(`Failed to fetch DocType meta for ${doctype}:`, e);
        return null;
      }
    }
    return null;
  }

  // Fetch link field options from target DocType
  async getLinkOptions(targetDoctype, limit = 100) {
    if (this.connection.isLive) {
      try {
        const res = await this.fetchERP(targetDoctype, {
          fields: ['name'],
          limit
        });
        return res || [];
      } catch (e) {
        console.error(`Failed to fetch link options for ${targetDoctype}:`, e);
        return [];
      }
    }
    return [];
  }

  // Fetch Form Number Configuration list
  async getFormNumberConfigurations() {
    if (this.connection.isLive) {
      try {
        const res = await this.callIslandChillMethod('get_form_number_configurations');
        if (Array.isArray(res) && res.length > 0) return res;

        const fallback = await this.fetchERP('Form number configuration', { fields: ['*'], limit: 200 });
        if (Array.isArray(fallback) && fallback.length > 0) return fallback;
      } catch (e) {
        console.warn('Could not fetch Form number configuration :', e);
      }
    }
    return [];
  }

  // Create custom Cleaning and Sanitation log record via RPC ignore_permissions
  async createCleaningSanitationRecord(doctype, data) {
    return this.saveDocRecord(doctype, data);
  }

  // Update/amend custom Cleaning and Sanitation log record
  async updateCleaningSanitationRecord(doctype, name, data) {
    if (this.connection.isLive) {
      try {
        const response = await this.makeRequest('PUT', doctype, name, data);
        return { success: true, name: response.data.name };
      } catch (e) {
        console.error(`Failed to update ${doctype} on ERPNext:`, e);
        throw e;
      }
    }
    return { success: true, name };
  }

  // Delete custom Cleaning and Sanitation log record
  async deleteCleaningSanitationRecord(doctype, name) {
    if (this.connection.isLive) {
      try {
        await this.makeRequest('DELETE', doctype, name);
        return { success: true };
      } catch (e) {
        console.error(`Failed to delete ${doctype} :`, e);
        throw e;
      }
    }
    return { success: true };
  }

  // Dynamic Configured DocType Resolver (Zero Hardcoded DocTypes)
  async getConfiguredDoctypes(category) {
    if (!this._cachedConfiguredDoctypes) {
      try {
        const res = await this.callIslandChillMethod('get_configured_form_doctypes');
        if (res && typeof res === 'object') {
          this._cachedConfiguredDoctypes = res;
        }
      } catch (e) {
        console.warn('Failed to load configured form doctypes from backend:', e);
      }
    }
    if (this._cachedConfiguredDoctypes && category && this._cachedConfiguredDoctypes[category]) {
      return this._cachedConfiguredDoctypes[category];
    }
    if (this._cachedConfiguredDoctypes && this._cachedConfiguredDoctypes.all) {
      return this._cachedConfiguredDoctypes.all;
    }
    return [];
  }

  // Fetch all Cleaning & Sanitation records dynamically across all configured cleaning DocTypes
  async fetchAllCleaningRecords(limit = 200) {
    try {
      const res = await this.callIslandChillMethod('get_all_cleaning_records', { limit });
      if (res && Array.isArray(res)) {
        const seen = new Set();
        return res.filter(r => {
          const k = `${r.id || r.name}::${r.doctype || r.type || ''}`;
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
      }
    } catch (e) {
      console.warn('Backend RPC get_all_cleaning_records failed, falling back to fetchERP:', e);
    }

    let doctypes = await this.getConfiguredDoctypes('cleaning');
    if (!doctypes || doctypes.length === 0) {
      try {
        const perms = await this.getUserPortalPermissions();
        if (perms && perms.allowed_forms) {
          const forms = Object.values(perms.allowed_forms);
          doctypes = forms.filter(f => (f.form_code || '').startsWith('clean-') && f.doctype_name).map(f => f.doctype_name);
        }
      } catch (_) {}
    }
    if (!doctypes || doctypes.length === 0) return [];

    try {
      const results = await Promise.allSettled(
        doctypes.map(dt => this.fetchERP(dt, { fields: ['*'], limit, order_by: 'creation desc' }))
      );

      const allRecords = [];
      results.forEach((res, index) => {
        const dt = doctypes[index];
        if (res.status === 'fulfilled' && Array.isArray(res.value)) {
          res.value.forEach(item => {
            let status = item.sanitation_result || item.status;
            if (!status && dt === 'Balance Check or Callibration') {
              const commentsStr = String(item.comments || '');
              if (commentsStr.includes('[Status: Fail]')) {
                status = 'Fail';
              } else if (commentsStr.includes('[Status: Pass]')) {
                status = 'Pass';
              } else {
                const w10 = parseFloat(item.weight_10g) || 0;
                const w20 = parseFloat(item.weight_20g) || 0;
                const w50 = parseFloat(item.weight_50g) || 0;
                const pass10 = (w10 === 0) || (Math.abs(w10 - 10.0) <= 0.2);
                const pass20 = (w20 === 0) || (Math.abs(w20 - 20.0) <= 0.4);
                const pass50 = (w50 === 0) || (Math.abs(w50 - 50.0) <= 1.0);
                status = (pass10 && pass20 && pass50) ? 'Pass' : 'Fail';
              }
            }
            if (!status) status = 'Clean';

            allRecords.push({
              id: item.name,
              name: item.name,
              type: dt,
              doctype: dt,
              timestamp: item.creation || item.modified || new Date().toISOString(),
              status: status,
              docstatus: item.docstatus,
              workflow_state: item.workflow_state,
              work_order: item.work_order || '',
              cleaner: item.operator_name || item.duties_performed_by || item.performed_by_operator || item.checked_by || 'Staff',
              supervisor: item.supervisor_name || item.checked_by || item.verified_by_supervisor || item.verified_by || '',
              operator_name: item.operator_name || item.duties_performed_by || item.performed_by_operator || item.checked_by || 'Staff',
              supervisor_name: item.supervisor_name || item.checked_by || item.verified_by_supervisor || item.verified_by || '',
              posting_date: item.date || (item.creation ? item.creation.split(' ')[0] : ''),
              posting_time: item.time || (item.creation ? item.creation.split(' ')[1] : ''),
              details: item
            });
          });
        }
      });

      const seenMap = new Map();
      for (const rec of allRecords) {
        const k = `${rec.id || rec.name}::${rec.doctype || rec.type || ''}`;
        if (!seenMap.has(k)) seenMap.set(k, rec);
      }
      const deduped = Array.from(seenMap.values());
      deduped.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
      return deduped;
    } catch (e) {
      console.error('Failed to fetch all cleaning records :', e);
      return [];
    }
  }

  // Fetch all Laboratory QA records dynamically across all configured Lab DocTypes
  async fetchAllLaboratoryRecords(limit = 200) {
    let doctypes = await this.getConfiguredDoctypes('laboratory');
    if (!doctypes || doctypes.length === 0) {
      try {
        const perms = await this.getUserPortalPermissions();
        if (perms && perms.allowed_forms) {
          const forms = Object.values(perms.allowed_forms);
          doctypes = forms.filter(f => (f.form_code || '').startsWith('form') && f.doctype_name).map(f => f.doctype_name);
        }
      } catch (_) {}
    }
    if (!doctypes || doctypes.length === 0) return [];

    try {
      const results = await Promise.allSettled(
        doctypes.map(dt => this.fetchERP(dt, { fields: ['*'], limit, order_by: 'creation desc' }))
      );

      const allRecords = [];
      results.forEach((res, index) => {
        const dt = doctypes[index];
        if (res.status === 'fulfilled' && Array.isArray(res.value)) {
          res.value.forEach(item => {
            const dateStr = item.date || item.date_of_analysis || item.posting_date || (item.creation ? item.creation.split(' ')[0] : '');
            const timeStr = item.time || item.posting_time || (item.creation ? item.creation.split(' ')[1] : '');
            allRecords.push({
              id: item.name,
              name: item.name,
              type: dt,
              doctype: dt,
              timestamp: item.creation || item.modified || new Date().toISOString(),
              date: dateStr,
              time: timeStr,
              docstatus: item.docstatus,
              workflow_state: item.workflow_state || (item.docstatus === 1 ? 'Approved' : 'Pending Verification'),
              status: item.workflow_state || (item.docstatus === 1 ? 'Approved' : 'Pending Verification'),
              work_order: item.work_order || '',
              analyst: item.analyst || item.chemist || item.testedBy || item.operator || item.user || item.owner || 'Lab Chemist',
              verified_by: item.verified_by || item.verified_by_supervisor || '',
              approved_by: item.approved_by || item.supervisor || item.approved_by_manager || '',
              remarks: item.remarks || item.comments || item.notes || '',
              details: item
            });
          });
        }
      });

      const seenMap = new Map();
      for (const rec of allRecords) {
        const k = `${rec.id || rec.name}::${rec.doctype || rec.type || ''}`;
        if (!seenMap.has(k)) seenMap.set(k, rec);
      }
      const deduped = Array.from(seenMap.values());
      deduped.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
      return deduped;
    } catch (e) {
      console.error('Failed to fetch all laboratory records :', e);
      return [];
    }
  }

  // Fetch all Health, Safety & Environment records dynamically across all configured Safety DocTypes
  async fetchAllSafetyRecords(limit = 200) {
    let doctypes = await this.getConfiguredDoctypes('safety');
    if (!doctypes || doctypes.length === 0) {
      try {
        const perms = await this.getUserPortalPermissions();
        if (perms && perms.allowed_forms) {
          const forms = Object.values(perms.allowed_forms);
          doctypes = forms.filter(f => (f.form_code || '').startsWith('safety-') && f.doctype_name).map(f => f.doctype_name);
        }
      } catch (_) {}
    }
    if (!doctypes || doctypes.length === 0) return [];

    try {
      const results = await Promise.allSettled(
        doctypes.map(dt => this.fetchERP(dt, { fields: ['*'], limit, order_by: 'creation desc' }))
      );

      const allRecords = [];
      results.forEach((res, index) => {
        const dt = doctypes[index];
        if (res.status === 'fulfilled' && Array.isArray(res.value)) {
          res.value.forEach(item => {
            const dateStr = item.date || item.date_notified || (item.creation ? item.creation.split(' ')[0] : '');
            const timeStr = item.time || item.incident_time || (item.creation ? item.creation.split(' ')[1] : '');
            allRecords.push({
              id: item.name,
              name: item.name,
              type: dt,
              doctype: dt,
              timestamp: item.creation || item.modified || new Date().toISOString(),
              date: dateStr,
              time: timeStr,
              docstatus: item.docstatus,
              workflow_state: item.workflow_state || (item.docstatus === 1 ? 'Approved' : 'Pending Verification'),
              status: item.workflow_state || (item.docstatus === 1 ? 'Approved' : 'Pending Verification'),
              work_order: item.work_order || '',
              injuredPerson: item.injured_person || item.employee_name || item.name || '',
              injured_person: item.injured_person || item.employee_name || item.name || '',
              operator: item.operator || item.reported_by || item.owner || 'Safety Officer',
              supervisor: item.supervisor || item.verified_by || '',
              incidentType: item.incident_type || '',
              details: item
            });
          });
        }
      });

      const seenMap = new Map();
      for (const rec of allRecords) {
        const k = `${rec.id || rec.name}::${rec.doctype || rec.type || ''}`;
        if (!seenMap.has(k)) seenMap.set(k, rec);
      }
      const deduped = Array.from(seenMap.values());
      deduped.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
      return deduped;
    } catch (e) {
      console.error('Failed to fetch all safety records :', e);
      return [];
    }
  }


  async getWorkOrderDashboard(limit = 20, start = 0, company = '', status = '', search = '') {
    const baseUrl = this.resolveUrl(this.connection.url);
    const companyQuery = company ? `&company=${encodeURIComponent(company)}` : '';
    const statusQuery = status ? `&status=${encodeURIComponent(status)}` : '';
    const searchQuery = search ? `&search=${encodeURIComponent(search)}` : '';

    const response = await fetch(
      `${baseUrl}/api/method/islandchill.api.manufacturing.get_work_order_dashboard?limit=${limit}&start=${start}${companyQuery}${statusQuery}${searchQuery}`,
      {
        method: "GET",
        credentials: "include",
        headers: {
          Accept: "application/json",
        },
      }
    );

    if (!response.ok) {
      throw new Error("Failed to fetch dashboard");
    }

    const json = await response.json();

    return json.message;
  }

  getWorkOrderPdfUrl(workOrderId, format = 'Standard', noLetterhead = 0) {
    const { url } = this.connection;
    const baseUrl = this.resolveUrl(url);
    return `${baseUrl}/api/method/frappe.utils.print_format.download_pdf?doctype=Work%20Order&name=${encodeURIComponent(workOrderId)}&format=${encodeURIComponent(format)}&no_letterhead=${noLetterhead}`;
  }

  async getWorkOrderStockTransactions(workOrderId) {
    if (!workOrderId) return { success: false, transactions: [] };
    if (this.connection.isLive) {
      try {
        const res = await this.callIslandChillMethod('get_work_order_stock_transactions', {
          work_order: workOrderId
        });
        return res || { success: false, transactions: [] };
      } catch (err) {
        console.error(`Failed to fetch stock transactions for Work Order ${workOrderId}:`, err);
        return { success: false, error: err.message, transactions: [] };
      }
    }
    return { success: true, transactions: [] };
  }

  async verifyForm(doctype, name, notes = '') {
    if (this.connection.isLive) {
      try {
        const response = await this.callIslandChillMethod('islandchill.api.workflow.verify_form', {
          doctype,
          name,
          notes
        });
        return response?.message || response;
      } catch (e) {
        console.error(`Failed to verify ${doctype} ${name}:`, e);
        throw e;
      }
    }
    return { success: true, name, workflow_state: 'Pending Approval' };
  }

  async approveForm(doctype, name, notes = '') {
    if (this.connection.isLive) {
      try {
        const response = await this.callIslandChillMethod('islandchill.api.workflow.approve_form', {
          doctype,
          name,
          notes
        });
        return response?.message || response;
      } catch (e) {
        console.error(`Failed to approve ${doctype} ${name}:`, e);
        throw e;
      }
    }
    return { success: true, name, workflow_state: 'Approved', docstatus: 1 };
  }

  async rejectForm(doctype, name, reason = '') {
    if (this.connection.isLive) {
      try {
        const response = await this.callIslandChillMethod('islandchill.api.workflow.reject_form', {
          doctype,
          name,
          reason
        });
        return response?.message || response;
      } catch (e) {
        console.error(`Failed to reject ${doctype} ${name}:`, e);
        throw e;
      }
    }
    return { success: true, name, workflow_state: 'Rejected', rejection_reason: reason };
  }

  async markFormIncident(doctype, name, incidentTitle = '', description = '') {
    if (this.connection.isLive) {
      try {
        const response = await this.callIslandChillMethod('islandchill.api.workflow.mark_form_incident', {
          doctype,
          name,
          incident_title: incidentTitle,
          description
        });
        return response?.message || response;
      } catch (e) {
        console.error(`Failed to mark incident for ${doctype} ${name}:`, e);
        throw e;
      }
    }
    return { success: true, incident_name: `INC-MOCK` };
  }

  // Fetch Plant Incident records
  async getIncidents(options = {}) {
    const conn = this.getConnectionSettings();
    if (conn.isLive || this.connection.isLive) {
      try {
        const incidents = await this.callIslandChillMethod('get_incidents', {
          status: options.status || '',
          line: options.line || '',
          limit: options.limit || 200
        });
        if (Array.isArray(incidents)) {
          return incidents;
        }
      } catch (e) {
        console.warn('[FrappeService] RPC get_incidents failed, falling back to fetchERP:', e);
      }

      try {
        const res = await this.fetchERP('Plant Incident', {
          fields: ['*'],
          limit: options.limit || 200,
          start: options.start || 0,
          order_by: options.order_by || 'creation desc'
        });
        return res || [];
      } catch (err) {
        console.error('[FrappeService] Failed to fetch Plant Incident :', err);
        throw err;
      }
    }
    return null;
  }

  // Create Plant Incident record
  async createIncident(data) {
    const conn = this.getConnectionSettings();
    if (conn.isLive || this.connection.isLive) {
      const statusMap = {
        'open': 'Open',
        'acknowledged': 'Acknowledged',
        'pending': 'Pending',
        'resolved': 'Resolved',
        'closed': 'Closed'
      };
      const cleanedData = { ...data };
      if (cleanedData.status) {
        const rawStatus = String(cleanedData.status).trim();
        cleanedData.status = statusMap[rawStatus.toLowerCase()] || (rawStatus.charAt(0).toUpperCase() + rawStatus.slice(1));
      }

      try {
        const res = await this.callIslandChillMethod('create_incident', { data: cleanedData });
        if (res) return res;
      } catch (e) {
        console.warn('[FrappeService] RPC create_incident failed, falling back to direct creation:', e);
      }

      try {
        const res = await this.makeRequest('POST', 'Plant Incident', '', cleanedData);
        return res?.data || res;
      } catch (err) {
        console.error('[FrappeService] Failed to create Plant Incident in ERPNext:', err);
        throw err;
      }
    }
    return null;
  }

  // Update Plant Incident investigation (RCA, CAPA, status)
  async updateIncidentInvestigation(data) {
    const conn = this.getConnectionSettings();
    if (conn.isLive || this.connection.isLive) {
      const statusMap = {
        'open': 'Open',
        'acknowledged': 'Acknowledged',
        'pending': 'Pending',
        'resolved': 'Resolved',
        'closed': 'Closed'
      };
      const rawStatus = String(data.status || '').trim();
      const normalizedStatus = statusMap[rawStatus.toLowerCase()] || (rawStatus ? rawStatus.charAt(0).toUpperCase() + rawStatus.slice(1) : undefined);

      try {
        const res = await this.callIslandChillMethod('update_incident_investigation', {
          incident_id: data.incidentId || data.incident_id || data.name || data.id,
          status: normalizedStatus || data.status,
          investigation_status: data.investigationStatus || data.investigation_status,
          root_cause: data.rootCause || data.root_cause_analysis,
          corrective_action: data.correctiveAction || data.corrective_action,
          downtime_minutes: data.downtimeMinutes ?? data.downtime_minutes,
          units_rejected: data.unitsRejected ?? data.units_rejected,
          resolved_by: data.resolvedBy || data.resolved_by,
          resolution_date: data.resolutionDate || data.resolution_date
        });
        if (res) return res;
      } catch (e) {
        console.warn('[FrappeService] RPC update_incident_investigation failed, falling back to direct update:', e);
      }

      const id = data.incidentId || data.incident_id || data.name || data.id;
      if (id) {
        try {
          const res = await this.makeRequest('PUT', 'Plant Incident', id, {
            status: normalizedStatus || data.status,
            investigation_status: data.investigationStatus || data.investigation_status,
            root_cause_analysis: data.rootCause || data.root_cause_analysis,
            corrective_action: data.correctiveAction || data.corrective_action,
            downtime_minutes: data.downtimeMinutes ?? data.downtime_minutes,
            units_rejected: data.unitsRejected ?? data.units_rejected,
            resolved_by: data.resolvedBy || data.resolved_by,
            resolution_date: data.resolutionDate || data.resolution_date
          });
          return res?.data || res;
        } catch (err) {
          console.error('[FrappeService] Failed to update Plant Incident in ERPNext:', err);
          throw err;
        }
      }
    }
    return null;
  }
}


export const frappe = new FrappeService();


