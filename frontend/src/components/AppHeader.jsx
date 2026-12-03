import React, { useState, useEffect, useCallback } from 'react';
import { frappe } from '../services/frappe';
import {
  Bell,
  Settings,
  Calendar,
  AlertTriangle,
  CheckCircle2,
  Headphones,
  X
} from 'lucide-react';

/**
 * AppHeader Component
 * Top header bar with welcome message, search, notification bell, and live clock.
 */
export default function AppHeader({
  currentUser,
  currentTime,
  showSearch = false,
  searchQuery,
  setSearchQuery,
  showNotifications,
  setShowNotifications,
  lowStockCount,
  inventory,
  tickets,
  setCurrentTab,
  setShowSettingsModal,
  setSettingsUrl,
  setSettingsApiKey,
  setSettingsApiSecret,
  setSyncStatusMsg
}) {
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);

  const loadNotifications = useCallback(async () => {
    const res = await frappe.getMesNotifications(15);
    setNotifications(res.notifications || []);
    setUnreadCount(Number(res.unread_count || 0));
  }, []);

  useEffect(() => {
    if (currentUser) {
      loadNotifications();
    }
  }, [currentUser, loadNotifications]);

  useEffect(() => {
    if (showNotifications) {
      loadNotifications();
    }
  }, [showNotifications, loadNotifications]);

  const handleMarkRead = async (name = null) => {
    await frappe.markMesNotificationRead(name);
    if (name) {
      setNotifications(prev => prev.map(n => n.name === name ? { ...n, read: 1 } : n));
      setUnreadCount(prev => Math.max(0, prev - 1));
    } else {
      setNotifications(prev => prev.map(n => ({ ...n, read: 1 })));
      setUnreadCount(0);
    }
  };

  const totalBadgeCount = (lowStockCount || 0) + unreadCount;
  const handleOpenSettings = () => {
    const conn = frappe.getConnectionSettings();
    setSettingsUrl(conn.url || 'https://demo.erpnext.com');
    setSettingsApiKey(conn.apiKey || '');
    setSettingsApiSecret(conn.apiSecret || '');
    setSyncStatusMsg('');
    setShowSettingsModal(true);
  };

  return (
    <header className="app-header">
      <div className="header-welcome">
        <h1>Welcome back, {currentUser.split(' ')[0]} 👋</h1>
        <p>Bottling Shop Floor Status.</p>
      </div>

      <div className="header-actions">
        {showSearch && (
          <div className="header-search">
            <svg className="header-search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <circle cx="10.5" cy="10.5" r="6.5" />
              <path d="m16 16 4.5 4.5" />
            </svg>
            <input
              type="search"
              aria-label="Search work orders by ID, item code, or item name"
              placeholder="Search work orders, items..."
              className="header-search-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
        )}

        {/* Notification Bell */}
        <div style={{ position: 'relative' }}>
          <button
            className="notification-bell"
            onClick={() => setShowNotifications(!showNotifications)}
            title="Notifications"
            style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
          >
            <Bell size={18} />
            {totalBadgeCount > 0 && <span className="bell-badge">{totalBadgeCount}</span>}
          </button>
          {showNotifications && (
            <div className="notification-dropdown">
              <div className="notification-header">
                <h3>Alerts & Messages</h3>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  {unreadCount > 0 && (
                    <button
                      onClick={() => handleMarkRead(null)}
                      style={{ fontSize: '11px', color: '#2563eb', background: 'transparent', border: 'none', cursor: 'pointer', fontWeight: 600 }}
                    >
                      Mark all read
                    </button>
                  )}
                  <button
                    onClick={() => setShowNotifications(false)}
                    style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: 'transparent', border: 'none', cursor: 'pointer' }}
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>
              <div className="notification-body">
                {/* Low Stock Items */}
                {Object.keys(inventory).filter(key => inventory[key].qty < inventory[key].minLevel).map(key => (
                  <div key={key} className="notification-item warning" onClick={() => { setCurrentTab('inventory'); setShowNotifications(false); }}>
                    <span className="notification-icon" style={{ display: 'inline-flex', color: 'var(--warning, #f59e0b)' }}>
                      <AlertTriangle size={18} />
                    </span>
                    <div className="notification-info">
                      <div className="notification-title">Low Stock: {inventory[key].name}</div>
                      <div className="notification-text">Current qty is {inventory[key].qty} {inventory[key].unit} (Threshold: {inventory[key].minLevel})</div>
                    </div>
                  </div>
                ))}
                {/* Live ERPNext Notifications */}
                {notifications.length > 0 || Object.keys(inventory).filter(key => inventory[key].qty < inventory[key].minLevel).length > 0 ? (
                  notifications.map(n => (
                    <div
                      key={n.name}
                      className={`notification-item ${n.read ? '' : 'info'}`}
                      style={{ opacity: n.read ? 0.72 : 1, cursor: 'pointer' }}
                      onClick={() => { if (!n.read) handleMarkRead(n.name); }}
                    >
                      <span className="notification-icon" style={{ display: 'inline-flex', color: n.read ? '#94a3b8' : 'var(--info, #3b82f6)' }}>
                        <Bell size={16} />
                      </span>
                      <div className="notification-info">
                        <div className="notification-title" style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
                          <span>{n.document_type || n.type || 'Notification'}{n.document_name ? `: ${n.document_name}` : ''}</span>
                          {!n.read && <span style={{ width: '7px', height: '7px', borderRadius: '50%', background: '#2563eb', flexShrink: 0, marginTop: '5px' }} />}
                        </div>
                        <div className="notification-text">{n.subject}</div>
                        {n.creation && <div style={{ fontSize: '10px', color: '#94a3b8', marginTop: '2px' }}>{n.creation}</div>}
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="notification-item">
                    <span className="notification-icon" style={{ display: 'inline-flex', color: '#94a3b8' }}>
                      <Bell size={16} />
                    </span>
                    <div className="notification-info">
                      <div className="notification-title">No New Notifications</div>
                      <div className="notification-text">You are all caught up.</div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Settings button */}
        <button
          className="notification-bell"
          onClick={handleOpenSettings}
          title="ERPNext Connection Settings"
          style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
        >
          <Settings size={18} />
        </button>

        {/* Date/Time Display */}
        <div className="date-selector" title={`Time zone: ${Intl.DateTimeFormat().resolvedOptions().timeZone}`}>
          <Calendar size={15} />
          <span>
            {currentTime.toLocaleDateString(undefined, {
              year: 'numeric',
              month: 'short',
              day: 'numeric'
            })} {currentTime.toLocaleTimeString(undefined, {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit'
            })}
          </span>
        </div>
      </div>
    </header>
  );
}
