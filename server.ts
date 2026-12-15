import express from 'express';
import http from 'http';
import crypto from 'crypto';
import path from 'path';
import fs from 'fs';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI } from '@google/genai';
import dotenv from 'dotenv';
import {
  AccountRole,
  AuthSessionRecord,
  StoredUserRecord,
  buildOtpAuthUri,
  checkLockout,
  clearFailedAttempts,
  consume2FAChallenge,
  consumeRecoveryCode,
  create2FAChallenge,
  createBearerSession,
  createUserAccount,
  delete2FAChallenge,
  deleteUserAccount,
  findUserByIdentifier,
  generateRandomStrongPin,
  generateTotpSecret,
  getEnvAdminPasscode,
  getPanicLockdownState,
  getSecurityAuditLog,
  getUserById,
  hasAnyAdminAccount,
  isDeviceTrustedForUser,
  isValidEmail,
  listAllSafeUsers,
  listUserSessions,
  recordFailedAttempt,
  recordOrTrustDevice,
  recordSecurityEvent,
  regenerateUserRecoveryCodes,
  removeTrustedDevice,
  revokeOtherSessions,
  revokeSessionByToken,
  sanitizeUser,
  saveUserRecord,
  setPanicLockdownState,
  setUserLastLogin,
  setUserSecurityPin,
  timingSafeEqualSecret,
  updateUserPassword,
  validatePasswordStrength,
  validateSecurityPin,
  verifyBearerToken,
  verifyPassword,
  verifyTotpCode,
  verifyUserSecurityPin,
} from './server/auth';

dotenv.config();

let aiClient: GoogleGenAI | null = null;
function getAi(): GoogleGenAI | null {
  if (!process.env.GEMINI_API_KEY) return null;
  if (!aiClient) {
    aiClient = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return aiClient;
}

interface InventoryItemDTO {
  id: string;
  name: string;
  sku: string;
  barcode?: string;
  category: string;
  currentStock: number;
  maxStock: number;
  reorderPoint?: number;
  unit: string;
  price: number;
  expiryDate: string;
  daysToExpiry?: number;
  status: string;
  location?: string;
  imageUrl?: string;
  packagingType?: string;
}

interface AIAction {
  type: 'refill' | 'batch_refill' | 'reorder_draft' | 'filter_view';
  sku?: string;
  quantity?: number;
  mode?: 'add' | 'set' | 'fill_to_max';
  items?: Array<{ sku: string; quantity: number; mode: 'add' | 'set' | 'fill_to_max' }>;
  reason?: string;
}

// Fallback Natural Language Parser with Multilingual & Hindi/Hinglish Support
function executeRuleBasedAssistant(message: string, inventory: InventoryItemDTO[], language: string = 'en') {
  const lower = message.toLowerCase().trim();
  const isHindiMode = language === 'hi' || /[\u0900-\u097F]/.test(message);
  const actions: AIAction[] = [];
  let reply = '';
  const suggestions: string[] = isHindiMode
    ? [
        '⚡ कम स्टॉक वाले सभी आइटम रीफिल करो',
        '⚠️ एक्सपायर होने वाले आइटम दिखाओ',
        '💰 गोदाम का कुल मूल्यांकन बताओ',
        '🍚 25 पैकेट बासमती चावल रीफिल करो',
      ]
    : [
        '⚡ Refill all low stock items',
        '⚠️ Show items expiring soon (<30 days)',
        '💰 Calculate warehouse total valuation',
        '🍚 Refill 25 units of Basmati Rice',
        '📊 Category valuation breakdown',
      ];

  // Common Hindi to SKU/Name keyword dictionary
  const HINDI_ITEM_MAP: Record<string, string[]> = {
    'RC-BAS-5KG': ['chawal', 'rice', 'basmati', 'chaawal'],
    'FL-CHK-10K': ['atta', 'aata', 'flour', 'gehu', 'chakki'],
    'OL-EV-750': ['olive', 'oil', 'tel', 'jaitun'],
    'DA-AM-500': ['butter', 'makkhan', 'makhan'],
    'MK-FC-1L': ['milk', 'doodh', 'dudh'],
    'GH-COW-1L': ['ghee', 'cow ghee', 'desi ghee'],
    'SG-REF-5KG': ['sugar', 'cheeni', 'chini', 'shakkar'],
    'ST-IOD-1KG': ['salt', 'namak'],
    'DL-TR-1KG': ['toor', 'dal', 'daal', 'arhar'],
    'PN-ML-500G': ['paneer', 'malai paneer'],
    'SP-GM-250': ['garam masala', 'masala', 'spices'],
    'TE-ASM-500': ['tea', 'chai', 'assam tea', 'patti'],
    'NT-ROA-500': ['cashew', 'kaju', 'dry fruit', 'nuts'],
    'CF-ARB-250': ['coffee', 'arabica'],
    'CH-CHD-1KG': ['cheese', 'cheddar'],
  };

  // 1. Refill ALL low/critical items (supports English + Hindi)
  const isBatchRefillAll =
    lower.includes('refill all') ||
    lower.includes('restock all') ||
    lower.includes('replenish all') ||
    (lower.includes('all') && (lower.includes('low') || lower.includes('critical') || lower.includes('reorder'))) ||
    lower.includes('sab low stock') ||
    lower.includes('saare low stock') ||
    lower.includes('sab replenish') ||
    lower.includes('kam stock bhar do') ||
    lower.includes('sab refill');

  if (isBatchRefillAll) {
    const lowItems = inventory.filter(
      (i) => i.status === 'LOW' || i.status === 'REORDER' || i.status === 'CRITICAL' || i.currentStock < i.maxStock * 0.4
    );

    if (lowItems.length === 0) {
      reply = `All inventory items are currently operating at healthy buffer levels! No urgent low-stock replenishment is required right now.`;
    } else {
      let totalAddedQty = 0;
      let totalCostInr = 0;

      const batchItems = lowItems.map((item) => {
        const needed = Math.max(1, Math.round(item.maxStock * 0.85) - item.currentStock);
        totalAddedQty += needed;
        totalCostInr += needed * item.price;
        return {
          sku: item.sku,
          quantity: needed,
          mode: 'add' as const,
        };
      });

      actions.push({
        type: 'batch_refill',
        items: batchItems,
        reason: `Restocking ${lowItems.length} low/critical stock items to 85%+ optimal threshold.`,
      });

      const itemsListStr = lowItems
        .map((i) => {
          const needed = Math.max(1, Math.round(i.maxStock * 0.85) - i.currentStock);
          return `• **${i.name}** (\`${i.sku}\`): **+${needed} ${i.unit}** (New: ${i.currentStock + needed}/${i.maxStock} — ₹${(needed * i.price).toLocaleString('en-IN')})`;
        })
        .join('\n');

      reply = `Understood! Prepared and executed batch replenishment for **${lowItems.length} low-stock SKUs**:\n\n${itemsListStr}\n\n• **Total Volume Added**: **${totalAddedQty} units**\n• **Replenishment Value**: **₹${totalCostInr.toLocaleString('en-IN', { minimumFractionDigits: 2 })}**\n• **Status**: All levels synchronized live across the warehouse database.`;
    }
    return { reply, actions, suggestions };
  }

  // 2. Specific Item Refill / Adjustment
  const isRefillCommand =
    lower.includes('refill') ||
    lower.includes('restock') ||
    lower.includes('add ') ||
    lower.includes('replenish') ||
    lower.includes('increase') ||
    lower.includes('badhao') ||
    lower.includes('bhar do') ||
    lower.includes('daalo') ||
    lower.includes('jodo');

  if (isRefillCommand) {
    // Look for numbers in message
    const numMatches = message.match(/\b\d+\b/g);
    const quantity = numMatches ? parseInt(numMatches[0], 10) : 20;

    // Find matching item in inventory using name, SKU, or Hindi keywords
    const matchedItem = inventory.find((item) => {
      const skuMatch = lower.includes(item.sku.toLowerCase());
      const nameParts = item.name.toLowerCase().split(/[\s,()]+/);
      const nameMatch = nameParts.some((part) => part.length > 2 && lower.includes(part));
      const hindiKeywords = HINDI_ITEM_MAP[item.sku] || [];
      const hindiMatch = hindiKeywords.some((kw) => lower.includes(kw));
      return skuMatch || nameMatch || hindiMatch;
    });

    if (matchedItem) {
      const mode = lower.includes('to full') || lower.includes('to max') || lower.includes('full bhar do')
        ? 'fill_to_max'
        : 'add';
      const actualQty = mode === 'fill_to_max' ? Math.max(1, matchedItem.maxStock - matchedItem.currentStock) : quantity;

      actions.push({
        type: 'refill',
        sku: matchedItem.sku,
        quantity: actualQty,
        mode,
        reason: `Refilled as requested via assistant command.`,
      });

      const newStockVal = mode === 'fill_to_max' ? matchedItem.maxStock : matchedItem.currentStock + actualQty;
      const unitStr = matchedItem.unit || 'units';

      reply = `✅ **Stock Refill Executed!**\n\nSuccessfully added **${actualQty} ${unitStr}** of **${matchedItem.name}** (\`${matchedItem.sku}\`).\n\n• **Previous Stock**: ${matchedItem.currentStock} / ${matchedItem.maxStock} ${unitStr}\n• **Updated Stock**: **${newStockVal} / ${matchedItem.maxStock}** ${unitStr} (${Math.round((newStockVal / matchedItem.maxStock) * 100)}% capacity)\n• **Line Valuation**: **₹${(newStockVal * matchedItem.price).toLocaleString('en-IN')}** (+₹${(actualQty * matchedItem.price).toLocaleString('en-IN')})\n• **Location**: ${matchedItem.location || 'Zone A'}`;
      return { reply, actions, suggestions };
    }
  }

  // 3. Expiring soon query (<30 days, <60 days)
  if (lower.includes('expir') || lower.includes('spoil') || lower.includes('shelf life') || lower.includes('khatam hone')) {
    const expiringItems = inventory
      .filter((i) => typeof i.daysToExpiry === 'number' && i.daysToExpiry <= 45)
      .sort((a, b) => (a.daysToExpiry ?? 999) - (b.daysToExpiry ?? 999));

    if (expiringItems.length === 0) {
      reply = `All active inventory batches have healthy shelf life integrity (>45 days remaining). No near-term expiry risks identified.`;
    } else {
      const list = expiringItems
        .map((i) => {
          const badge = (i.daysToExpiry ?? 99) <= 15 ? '🚨 CRITICAL' : '⚠️ WARNING';
          return `• **${i.name}** (\`${i.sku}\`): **${i.daysToExpiry} days remaining** (${i.expiryDate}) — ${i.currentStock} ${i.unit} (${badge}) in ${i.location || 'Warehouse'}`;
        })
        .join('\n');
      reply = `⚠️ **Shelf Life & Expiry Advisory**:\n\nIdentified **${expiringItems.length} batches** with near-term expiration dates:\n\n${list}\n\n*Action*: Prioritize FIFO dispatch or schedule immediate promotion in the Analytics panel.`;
    }
    return { reply, actions, suggestions };
  }

  // 4. Low stock / Reorder query
  if (
    lower.includes('low') ||
    lower.includes('critical') ||
    lower.includes('shortage') ||
    lower.includes('kam stock') ||
    lower.includes('reorder')
  ) {
    const lowItems = inventory.filter(
      (i) => i.status === 'LOW' || i.status === 'REORDER' || i.status === 'CRITICAL' || i.currentStock < i.maxStock * 0.3
    );

    if (lowItems.length === 0) {
      reply = `All inventory items are currently well above safety thresholds. Stock capacity is optimal!`;
    } else {
      let costToReplenish = 0;
      const list = lowItems
        .map((i) => {
          const needed = Math.max(1, i.maxStock - i.currentStock);
          costToReplenish += needed * i.price;
          return `• **${i.name}** (\`${i.sku}\`): **${i.currentStock} / ${i.maxStock}** ${i.unit} (${Math.round((i.currentStock / i.maxStock) * 100)}%) — Status: **${i.status}**`;
        })
        .join('\n');
      reply = `🔍 **Low Stock Advisory (${lowItems.length} SKUs)**:\n\n${list}\n\n• **Estimated Budget to Top-Up to 100%**: **₹${costToReplenish.toLocaleString('en-IN')}**\n\n*Quick Action*: Would you like me to **Refill all low stock items** now?`;
    }
    return { reply, actions, suggestions };
  }

  // 5. Valuation query (rupees, valuation, worth, cost)
  if (
    lower.includes('value') ||
    lower.includes('worth') ||
    lower.includes('valuation') ||
    lower.includes('money') ||
    lower.includes('moolya') ||
    lower.includes('keemat') ||
    lower.includes('cost')
  ) {
    const totalValuation = inventory.reduce((sum, i) => sum + i.currentStock * i.price, 0);
    const sorted = [...inventory].sort((a, b) => b.currentStock * b.price - a.currentStock * a.price);
    const topItem = sorted[0];

    // Category breakdown
    const catMap: Record<string, number> = {};
    for (const it of inventory) {
      catMap[it.category] = (catMap[it.category] || 0) + it.currentStock * it.price;
    }
    const catBreakdown = Object.entries(catMap)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([cat, val]) => `  - **${cat}**: ₹${val.toLocaleString('en-IN', { maximumFractionDigits: 0 })} (${Math.round((val / totalValuation) * 100)}%)`)
      .join('\n');

    reply = `📊 **Warehouse Valuation Summary**:\n\n• **Total Holding Valuation**: **₹${totalValuation.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}**\n• **Total Active SKUs**: **${inventory.length} items**\n• **Highest Value Holding**: **${topItem?.name}** (\`${topItem?.sku}\`) at **₹${(topItem ? topItem.currentStock * topItem.price : 0).toLocaleString('en-IN')}**\n• **Top Category Holdings**:\n${catBreakdown}\n• **Currency Standard**: Indian Rupee (INR / ₹)`;
    return { reply, actions, suggestions };
  }

  // 6. Category query
  const categories = ['dairy', 'grains', 'spices', 'beverages', 'oils', 'nuts', 'sweets'];
  const matchedCat = categories.find((c) => lower.includes(c));
  if (matchedCat) {
    const itemsInCat = inventory.filter((i) => i.category.toLowerCase().includes(matchedCat));
    if (itemsInCat.length > 0) {
      const catVal = itemsInCat.reduce((sum, i) => sum + i.currentStock * i.price, 0);
      const list = itemsInCat
        .map((i) => `• **${i.name}** (\`${i.sku}\`): ${i.currentStock} / ${i.maxStock} ${i.unit} (₹${(i.currentStock * i.price).toLocaleString('en-IN')})`)
        .join('\n');
      reply = `📦 **Category Spotlight: ${matchedCat.toUpperCase()}** (${itemsInCat.length} SKUs):\n\n${list}\n\n• **Total Category Valuation**: **₹${catVal.toLocaleString('en-IN')}**`;
      return { reply, actions, suggestions };
    }
  }

  // Default general assistant response
  reply = `Hello! I am your **OmniStock AI Assistant** powered by Gemini. I monitor warehouse inventory in real time and can execute instant replenishment commands or provide deep analytics.\n\n**Try asking:**\n• "Refill 25 units of Royal Basmati Rice"\n• "Refill all low stock items"\n• "Show items expiring this month"\n• "What is our current total warehouse valuation?"\n• "कम स्टॉक वाले सभी आइटम रीफिल करो"`;

  return { reply, actions, suggestions };
}

interface MobileScanRecord {
  id: string;
  sku: string;
  barcode: string;
  itemName: string;
  delta: number;
  previousStock: number;
  newStock: number;
  unit: string;
  deviceName: string;
  timestamp: number;
}

interface MobilePairingSession {
  sessionId: string;
  pairingCode: string; // 6-digit numeric serial shown on main PC
  status: 'waiting_qr' | 'qr_scanned' | 'paired';
  createdAt: number;
  expiresAt: number;
  qrScannedAt?: number;
  pairedAt?: number;
  failedAttempts: number;
  deviceName?: string;
  deviceToken?: string;
  scansCount: number;
  lastScan?: MobileScanRecord;
}

// Global in-memory cache for live inventory & mobile pairing sessions
const serverInventory = new Map<string, InventoryItemDTO>();
const mobileSessions = new Map<string, MobilePairingSession>();
const wsClients = new Map<
  WebSocket,
  { sessionId?: string; role?: 'pc' | 'mobile'; authenticated: boolean; pairedMobile?: boolean }
>();

function generateSixDigitCode(): string {
  return String(crypto.randomInt(100000, 1000000));
}

function generateSessionId(): string {
  return `PAIR-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function broadcastWsEvent(payload: Record<string, any>, targetSessionId?: string) {
  const encoded = JSON.stringify(payload);
  const isInventoryPayload = String(payload?.type || '').startsWith('inventory:');
  for (const [client, meta] of wsClients.entries()) {
    if (client.readyState === WebSocket.OPEN && meta.authenticated) {
      if (meta.role === 'mobile' && isInventoryPayload && !meta.pairedMobile) {
        continue;
      }
      const matchesSession =
        !targetSessionId ||
        meta.sessionId === targetSessionId ||
        (meta.role === 'pc' && !meta.sessionId);
      if (matchesSession) {
        try {
          client.send(encoded);
        } catch {
          // Ignore closed socket
        }
      }
    }
  }
}

// Persistent storage file path
const DATA_DIR = path.join(process.cwd(), 'data');
const INVENTORY_FILE = path.join(DATA_DIR, 'inventory.json');
const MOBILE_SESSIONS_FILE = path.join(DATA_DIR, 'mobile_sessions.json');

function ensureDataDir() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
  } catch (e) {
    console.warn('Failed to ensure data dir:', e);
  }
}

function saveMobileSessionsToDisk() {
  try {
    ensureDataDir();
    const now = Date.now();
    const active = Array.from(mobileSessions.values()).filter(
      (s) => s.status === 'paired' || s.expiresAt > now
    );
    fs.writeFileSync(MOBILE_SESSIONS_FILE, JSON.stringify(active, null, 2), 'utf-8');
  } catch (err) {
    console.warn('Could not save mobile sessions to disk:', err);
  }
}

function loadMobileSessionsFromDisk() {
  try {
    if (fs.existsSync(MOBILE_SESSIONS_FILE)) {
      const raw = fs.readFileSync(MOBILE_SESSIONS_FILE, 'utf-8');
      const list = JSON.parse(raw);
      const now = Date.now();
      if (Array.isArray(list)) {
        for (const s of list) {
          if (s && s.sessionId && (s.status === 'paired' || s.expiresAt > now)) {
            mobileSessions.set(String(s.sessionId).trim().toUpperCase(), s);
          }
        }
      }
    }
  } catch (err) {
    console.warn('Could not load mobile sessions from disk:', err);
  }
}

function saveInventoryToDisk() {
  try {
    ensureDataDir();
    const items = Array.from(serverInventory.values());
    fs.writeFileSync(INVENTORY_FILE, JSON.stringify(items, null, 2), 'utf-8');
  } catch (err) {
    console.warn('Could not save inventory to disk:', err);
  }
}

function loadInventoryFromDisk() {
  try {
    if (fs.existsSync(INVENTORY_FILE)) {
      const raw = fs.readFileSync(INVENTORY_FILE, 'utf-8');
      const items = JSON.parse(raw);
      if (Array.isArray(items) && items.length > 0) {
        for (const item of items) {
          if (item && item.sku) {
            const existing = serverInventory.get(item.sku.toUpperCase());
            serverInventory.set(item.sku.toUpperCase(), {
              ...existing,
              ...item,
              barcode: item.barcode || existing?.barcode,
            });
          }
        }
        return true;
      }
    }
  } catch (err) {
    console.warn('Could not load inventory from disk:', err);
  }
  return false;
}

// Preload baseline items with retail EAN-13 barcodes
const DEFAULT_BASELINE_ITEMS: InventoryItemDTO[] = [
  { id: 'item-1', name: 'Extra Virgin Olive Oil', sku: 'OO-EV-100', barcode: '8901058851014', category: 'Pantry', currentStock: 12, maxStock: 100, reorderPoint: 25, unit: 'bottles (750ml)', price: 950, expiryDate: '2027-10-15', status: 'LOW', location: 'Zone P-03' },
  { id: 'item-2', name: 'Organic Whole Wheat Flour (Atta)', sku: 'FL-ORG-AP', barcode: '8901058851021', category: 'Dry Goods', currentStock: 840, maxStock: 1000, reorderPoint: 250, unit: 'kg', price: 48, expiryDate: '2026-11-05', status: 'OPTIMAL', location: 'Zone D-12' },
  { id: 'item-3', name: 'Salted Dairy Butter (500g)', sku: 'BT-GF-SLT', barcode: '8901058851038', category: 'Dairy', currentStock: 45, maxStock: 150, reorderPoint: 50, unit: 'blocks (500g)', price: 280, expiryDate: '2026-09-16', status: 'REORDER', location: 'Cold Storage #2' },
  { id: 'item-4', name: 'Durum Wheat Pasta (500g)', sku: 'PS-WG-250', barcode: '8901058851045', category: 'Dry Goods', currentStock: 210, maxStock: 250, reorderPoint: 60, unit: 'packs (500g)', price: 145, expiryDate: '2028-02-03', status: 'OPTIMAL', location: 'Zone D-04' },
  { id: 'item-5', name: 'Iodized Table Salt', sku: 'SL-SEA-FINE', barcode: '8901058851052', category: 'Spices', currentStock: 5000, maxStock: 5000, reorderPoint: 1000, unit: 'kg', price: 24, expiryDate: 'N/A', status: 'FULL', location: 'Zone S-01' },
  { id: 'item-6', name: 'Aged Balsamic Vinegar (500ml)', sku: 'BV-MOD-250', barcode: '8901058851069', category: 'Pantry', currentStock: 8, maxStock: 50, reorderPoint: 15, unit: 'bottles (500ml)', price: 620, expiryDate: '2028-08-12', status: 'LOW', location: 'Zone P-08' },
  { id: 'item-7', name: 'Royal Basmati Rice (5kg)', sku: 'RC-BAS-5KG', barcode: '8901058851076', category: 'Dry Goods', currentStock: 420, maxStock: 500, reorderPoint: 120, unit: 'bags (5kg)', price: 740, expiryDate: '2027-08-12', status: 'OPTIMAL', location: 'Zone D-08' },
  { id: 'item-8', name: 'Fresh Dairy Heavy Cream (1L)', sku: 'DY-CRM-1L', barcode: '8901058851083', category: 'Dairy', currentStock: 15, maxStock: 60, reorderPoint: 20, unit: 'cartons (1L)', price: 230, expiryDate: '2027-01-10', status: 'REORDER', location: 'Cold Storage #1' },
];

for (const item of DEFAULT_BASELINE_ITEMS) {
  serverInventory.set(item.sku.toUpperCase(), item);
}

// Load any previously persisted items & pairing sessions from disk to survive restarts and refresh
loadInventoryFromDisk();
loadMobileSessionsFromDisk();

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });
  const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;

  const wsAlive = new WeakMap<WebSocket, boolean>();

  wss.on('connection', (ws) => {
    wsClients.set(ws, { authenticated: false });
    wsAlive.set(ws, true);

    ws.on('pong', () => {
      wsAlive.set(ws, true);
    });

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg && msg.type === 'subscribe') {
          if (msg.role === 'mobile') {
            const sid = typeof msg.sessionId === 'string' ? msg.sessionId.trim().toUpperCase() : '';
            const session = sid ? mobileSessions.get(sid) : undefined;
            if (!session) {
              ws.send(JSON.stringify({ type: 'ws:unauthorized', error: 'Invalid pairing session' }));
              return;
            }
            const pairedMobile = Boolean(
              session.status === 'paired' &&
                typeof msg.deviceToken === 'string' &&
                session.deviceToken &&
                timingSafeEqualSecret(msg.deviceToken, session.deviceToken)
            );
            wsClients.set(ws, {
              sessionId: sid,
              role: 'mobile',
              authenticated: true,
              pairedMobile,
            });
            ws.send(JSON.stringify({ type: 'ws:ready', role: 'mobile', paired: pairedMobile, timestamp: Date.now() }));
          } else {
            const verified = verifyBearerToken(typeof msg.token === 'string' ? msg.token : '');
            if (!verified) {
              ws.send(JSON.stringify({ type: 'ws:unauthorized', error: 'Sign in required' }));
              return;
            }
            wsClients.set(ws, {
              sessionId: typeof msg.sessionId === 'string' ? msg.sessionId.trim().toUpperCase() : undefined,
              role: 'pc',
              authenticated: true,
              pairedMobile: false,
            });
            ws.send(JSON.stringify({ type: 'ws:ready', role: 'pc', timestamp: Date.now() }));
          }
        } else if (msg && msg.type === 'ping') {
          ws.send(JSON.stringify({ type: 'pong', timestamp: Date.now() }));
        }
      } catch {
        // Ignore malformed messages
      }
    });

    ws.on('close', () => {
      wsClients.delete(ws);
    });
  });

  // Keep WebSocket connections alive across Cloud Run / nginx idle timeouts
  const wsPingInterval = setInterval(() => {
    for (const client of wss.clients) {
      if (wsAlive.get(client) === false) {
        wsClients.delete(client);
        client.terminate();
        continue;
      }
      wsAlive.set(client, false);
      try {
        client.ping();
      } catch {
        // Ignore closed socket
      }
    }
  }, 25000);

  wss.on('close', () => {
    clearInterval(wsPingInterval);
  });

  app.set('trust proxy', true);

  // Scoped Origin CORS & security headers
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self)');

    const reqOrigin = req.headers.origin;
    if (reqOrigin) {
      let allowed = false;
      try {
        const parsed = new URL(reqOrigin);
        const reqHost = (req.get('x-forwarded-host') || req.get('host') || '').toLowerCase();
        const appUrlHost = process.env.APP_URL ? new URL(process.env.APP_URL).host.toLowerCase() : '';
        if (
          parsed.host.toLowerCase() === reqHost ||
          (appUrlHost && parsed.host.toLowerCase() === appUrlHost) ||
          parsed.hostname === 'localhost' ||
          parsed.hostname === '127.0.0.1' ||
          /^ais-(?:dev|pre)-[a-z0-9-]+\.run\.app$/i.test(parsed.hostname)
        ) {
          allowed = true;
        }
      } catch {
        allowed = false;
      }

      if (allowed) {
        res.setHeader('Access-Control-Allow-Origin', reqOrigin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
        res.setHeader(
          'Access-Control-Allow-Headers',
          'Origin, X-Requested-With, Content-Type, Accept, Authorization, X-Mobile-Token'
        );
      }
    }

    if (req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }
    next();
  });

  app.use(express.json({ limit: '1mb' }));

  interface AuthenticatedRequest extends express.Request {
    authUser?: StoredUserRecord;
    authSession?: AuthSessionRecord;
  }

  function extractBearer(req: express.Request): string {
    const authHeader = req.headers.authorization || '';
    if (authHeader.startsWith('Bearer ')) {
      return authHeader.slice(7).trim();
    }
    return '';
  }

  function getClientIp(req: express.Request): string {
    const fwd = req.headers['x-forwarded-for'];
    if (typeof fwd === 'string' && fwd.length > 0) {
      return fwd.split(',')[0].trim();
    }
    return req.ip || req.socket.remoteAddress || 'unknown';
  }

  const requireAuth: express.RequestHandler = (req: AuthenticatedRequest, res, next) => {
    const token = extractBearer(req);
    const verified = verifyBearerToken(token);
    if (!verified) {
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return;
    }
    const lockdown = getPanicLockdownState();
    if (lockdown.panicLockdown && !verified.user.isAdmin) {
      res.status(423).json({
        error: lockdown.lockdownReason || 'Emergency Administrator Lockdown is active.',
      });
      return;
    }
    req.authUser = verified.user;
    req.authSession = verified.session;
    next();
  };

  const requireAdmin: express.RequestHandler = (req: AuthenticatedRequest, res, next) => {
    if (!req.authUser || (!req.authUser.isAdmin && req.authUser.roleKey !== 'admin')) {
      res.status(403).json({ error: 'Administrator privileges required for this action.' });
      return;
    }
    next();
  };

  const requireManagerOrAdmin: express.RequestHandler = (req: AuthenticatedRequest, res, next) => {
    const allowedRoles = new Set(['admin', 'kitchen_manager', 'head_chef', 'procurement']);
    if (!req.authUser || (!req.authUser.isAdmin && !allowedRoles.has(req.authUser.roleKey))) {
      res.status(403).json({ error: 'Manager or Administrator role required to remove inventory SKUs.' });
      return;
    }
    next();
  };

  // Health check endpoint (minimal status)
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'OmniStock Smart Inventory Engine',
    });
  });

  // ============================================================================
  // SERVER-SIDE AUTHENTICATION, ADMIN BOOTSTRAP, LOGIN OTP, 2FA & SECURITY AUDIT
  // ============================================================================

  app.get('/api/auth/bootstrap-status', (_req, res) => {
    const hasEnvPasscode = Boolean(getEnvAdminPasscode());
    const adminExists = hasAnyAdminAccount();
    const lockdown = getPanicLockdownState();
    res.json({
      success: true,
      needsAdminSetup: !adminExists && !hasEnvPasscode,
      hasEnvAdminPasscode: hasEnvPasscode,
      panicLockdown: lockdown.panicLockdown,
      lockdownReason: lockdown.lockdownReason,
    });
  });

  app.post('/api/auth/bootstrap-admin', (req, res) => {
    try {
      if (hasAnyAdminAccount() || getEnvAdminPasscode()) {
        res.status(409).json({ error: 'Initial administrator account has already been configured.' });
        return;
      }

      const { name, email, staffId, password, securityPin, pinImmutable = true, deviceId, deviceLabel } = req.body || {};
      if (!name || typeof name !== 'string' || name.trim().length < 2) {
        res.status(400).json({ error: 'Full administrator name is required.' });
        return;
      }
      if (!isValidEmail(email)) {
        res.status(400).json({ error: 'Please enter a valid real email address.' });
        return;
      }
      const pwCheck = validatePasswordStrength(password);
      if (!pwCheck.valid) {
        res.status(400).json({ error: pwCheck.error });
        return;
      }
      const pinCheck = validateSecurityPin(securityPin);
      if (!pinCheck.valid) {
        res.status(400).json({ error: pinCheck.error });
        return;
      }

      const { user: admin, recoveryCodes } = createUserAccount({
        name: name.trim(),
        email: email.trim(),
        staffId: typeof staffId === 'string' && staffId.trim() ? staffId.trim() : 'S-1001',
        roleKey: 'admin',
        password,
        securityPin: pinCheck.cleanPin,
        pinImmutable: pinImmutable !== false,
        isAdmin: true,
      });

      const ip = getClientIp(req);
      if (deviceId) {
        recordOrTrustDevice(admin.id, String(deviceId), String(deviceLabel || 'Primary Admin PC'), ip, true);
      }
      setUserLastLogin(admin.id);

      const { token } = createBearerSession(admin, deviceLabel || 'Initial Admin Workstation', deviceId);
      recordSecurityEvent({
        event: 'ADMIN_CLAIMED',
        actorEmail: admin.email,
        actorName: admin.name,
        ip,
        status: 'success',
        detail: `Administrator claimed (${admin.staffId}) with ${admin.pinImmutable ? 'Unresettable' : 'Custom'} 6-Digit 2SV Code + 8 Recovery Codes`,
      });

      res.json({
        success: true,
        token,
        user: sanitizeUser(admin),
        recoveryCodes,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to initialize administrator account.' });
    }
  });

  // Verified Sign In Step 1: Verify Password + Brute-Force Protection + Lockdown Check -> Issue 2-Step Verification Challenge
  app.post('/api/auth/login', (req, res) => {
    try {
      const { identifier, password, deviceId, deviceLabel } = req.body || {};
      if (!identifier || typeof identifier !== 'string' || !password || typeof password !== 'string') {
        res.status(400).json({ error: 'Staff ID / Email and Password are required.' });
        return;
      }

      const cleanId = identifier.trim().toLowerCase();
      const ip = getClientIp(req);
      const rateKey = `${ip}:${cleanId}`;
      const lockState = checkLockout(rateKey);
      if (lockState.locked) {
        res.status(429).json({
          error: `Too many failed sign-in attempts. Account temporarily locked for ${Math.ceil(lockState.retryAfterSeconds / 60)} min.`,
          retryAfterSeconds: lockState.retryAfterSeconds,
        });
        return;
      }

      let user = findUserByIdentifier(cleanId);
      const envPasscode = getEnvAdminPasscode();
      let authenticated = false;

      if (envPasscode && timingSafeEqualSecret(password, envPasscode)) {
        if (user && user.isAdmin) {
          authenticated = true;
        } else if (!hasAnyAdminAccount() && (cleanId === 'admin' || isValidEmail(cleanId))) {
          const emailForAdmin = isValidEmail(cleanId) ? cleanId : 'admin@omnistock.local';
          const created = createUserAccount({
            name: 'Workspace Administrator',
            email: emailForAdmin,
            staffId: 'S-1001',
            roleKey: 'admin',
            password: crypto.randomBytes(24).toString('hex'),
            isAdmin: true,
          });
          user = created.user;
          authenticated = true;
        }
      }

      if (!authenticated && user) {
        authenticated = verifyPassword(password, user.passwordHash, user.passwordSalt);
      } else if (!authenticated && !user) {
        crypto.scryptSync(password, 'omnistock-dummy-salt', 64);
      }

      if (!authenticated || !user) {
        const failInfo = recordFailedAttempt(rateKey);
        recordSecurityEvent({
          event: failInfo.locked ? 'LOCKOUT_TRIGGERED' : 'LOGIN_FAILED',
          actorEmail: cleanId,
          actorName: user?.name || 'Unknown Operator',
          ip,
          status: failInfo.locked ? 'blocked' : 'warning',
          detail: failInfo.locked
            ? `Brute-force protection locked sign-in for 5 minutes`
            : `Invalid credentials (${failInfo.attemptsRemaining} attempts left)`,
        });

        if (failInfo.locked) {
          res.status(429).json({
            error: 'Too many incorrect password attempts. Locked for 5 minutes.',
            retryAfterSeconds: failInfo.retryAfterSeconds,
          });
          return;
        }

        res.status(401).json({
          error: `Invalid Staff ID/Email or Password. (${failInfo.attemptsRemaining} attempts remaining)`,
          attemptsRemaining: failInfo.attemptsRemaining,
        });
        return;
      }

      const lockdown = getPanicLockdownState();
      if (lockdown.panicLockdown && !user.isAdmin) {
        recordSecurityEvent({
          event: 'LOCKDOWN_BLOCKED',
          actorEmail: user.email,
          actorName: user.name,
          ip,
          status: 'blocked',
          detail: 'Blocked staff sign-in because Emergency Administrator Lockdown is active',
        });
        res.status(423).json({
          error: lockdown.lockdownReason || 'Emergency Administrator Lockdown is active. Only the Administrator can sign in.',
        });
        return;
      }

      clearFailedAttempts(rateKey);

      const hasSecurityPin = Boolean(user.securityPinHash && user.securityPinSalt);
      const totpEnabled = Boolean(user.twoFactorEnabled && user.totpSecret);
      const strictDualFactor = Boolean(user.strictDualFactor && hasSecurityPin && totpEnabled);
      const isNewDevice = Boolean(deviceId && !isDeviceTrustedForUser(user, String(deviceId)));

      const { challengeToken, expiresAt } = create2FAChallenge(user.id, {
        deviceId: deviceId ? String(deviceId) : undefined,
        deviceLabel: deviceLabel ? String(deviceLabel) : undefined,
        isNewDevice,
      });

      recordSecurityEvent({
        event: '2SV_CHALLENGE_ISSUED',
        actorEmail: user.email,
        actorName: user.name,
        ip,
        status: isNewDevice ? 'warning' : 'success',
        detail: isNewDevice
          ? `Password verified from new workstation — awaiting 2-Step Verification`
          : `Password verified — awaiting 2-Step Verification`,
      });

      res.json({
        success: true,
        requires2FA: true,
        challengeToken,
        expiresAt,
        hasSecurityPin,
        needsPinEnrollment: !hasSecurityPin,
        pinImmutable: Boolean(user.pinImmutable),
        totpEnabled,
        strictDualFactor,
        remainingRecoveryCodes: Array.isArray(user.recoveryCodeHashes) ? user.recoveryCodeHashes.length : 0,
        isNewDevice,
        userHint: {
          name: user.name,
          email: user.email,
          staffId: user.staffId,
        },
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Sign in failed.' });
    }
  });

  // Verified Sign In Step 2: Verify Unresettable 6-Digit PIN, Authenticator TOTP, Dual-Factor, or Emergency Recovery Code
  app.post('/api/auth/verify-2fa', (req, res) => {
    try {
      const {
        challengeToken,
        code,
        pin,
        totpCode,
        recoveryCode,
        enrollPin,
        enrollPinImmutable = true,
        deviceLabel,
        deviceId,
        trustDevice = true,
      } = req.body || {};

      if (!challengeToken) {
        res.status(400).json({ error: 'Active 2-Step challenge token is required.' });
        return;
      }

      const challenge = consume2FAChallenge(String(challengeToken));
      if (!challenge) {
        res.status(401).json({ error: 'Verification window expired. Please sign in again.' });
        return;
      }

      const user = getUserById(challenge.userId);
      if (!user) {
        delete2FAChallenge(String(challengeToken));
        res.status(401).json({ error: 'Account invalid. Sign in again.' });
        return;
      }

      const ip = getClientIp(req);
      const hasPin = Boolean(user.securityPinHash && user.securityPinSalt);
      const hasTotp = Boolean(user.twoFactorEnabled && user.totpSecret);
      const strictDual = Boolean(user.strictDualFactor && hasPin && hasTotp);

      let verifiedMethod = '';
      let recoveryUsed = false;

      // Path A: First-time PIN enrollment ONLY if the account doesn't have a Security PIN yet (e.g. env-passcode first login)
      if (!hasPin && enrollPin) {
        const pinCheck = validateSecurityPin(String(enrollPin));
        if (!pinCheck.valid) {
          res.status(400).json({ error: pinCheck.error });
          return;
        }
        setUserSecurityPin(user.id, pinCheck.cleanPin, enrollPinImmutable !== false);
        verifiedMethod = '6-Digit Unresettable Security Code Enrolled';
      } else if (recoveryCode && String(recoveryCode).trim()) {
        // Path B: Single-Use Cryptographic Emergency Recovery Code
        const consumed = consumeRecoveryCode(user.id, String(recoveryCode));
        if (!consumed) {
          challenge.failedAttempts += 1;
          recordSecurityEvent({
            event: 'RECOVERY_CODE_FAILED',
            actorEmail: user.email,
            actorName: user.name,
            ip,
            status: 'warning',
            detail: 'Invalid emergency recovery code attempted',
          });
          if (challenge.failedAttempts >= 5) {
            delete2FAChallenge(String(challengeToken));
            res.status(429).json({ error: 'Too many invalid 2-step attempts. Please sign in again.' });
            return;
          }
          res.status(401).json({
            error: `Invalid or already-used recovery code. (${Math.max(0, 5 - challenge.failedAttempts)} attempts left)`,
          });
          return;
        }
        verifiedMethod = 'Single-Use Emergency Recovery Code';
        recoveryUsed = true;
      } else if (strictDual) {
        // Path C: Strict Dual-Factor Mode -> MUST satisfy BOTH Unresettable 6-Digit Security Code AND TOTP
        const pinOk = verifyUserSecurityPin(user, String(pin || ''));
        const totpOk = user.totpSecret ? verifyTotpCode(user.totpSecret, String(totpCode || '')) : false;
        if (!pinOk || !totpOk) {
          challenge.failedAttempts += 1;
          recordSecurityEvent({
            event: 'STRICT_2SV_FAILED',
            actorEmail: user.email,
            actorName: user.name,
            ip,
            status: 'warning',
            detail: `Strict Dual-Factor failed (PIN=${pinOk ? 'ok' : 'bad'}, TOTP=${totpOk ? 'ok' : 'bad'})`,
          });
          if (challenge.failedAttempts >= 5) {
            delete2FAChallenge(String(challengeToken));
            res.status(429).json({ error: 'Too many failed dual-factor attempts. Sign in again.' });
            return;
          }
          res.status(401).json({
            error: `Both your 6-Digit Security Code and Authenticator TOTP code must match. (${Math.max(0, 5 - challenge.failedAttempts)} attempts left)`,
          });
          return;
        }
        verifiedMethod = 'Strict Dual-Factor (Unresettable 6-Digit Code + Authenticator TOTP)';
      } else {
        // Path D: Standard 2-Step Verification -> Unresettable 6-Digit Security Code OR Authenticator TOTP
        const candidatePin = String(pin || code || '').trim();
        const candidateTotp = String(totpCode || code || '').trim();
        const pinOk = hasPin && verifyUserSecurityPin(user, candidatePin);
        const totpOk = Boolean(hasTotp && user.totpSecret && verifyTotpCode(user.totpSecret, candidateTotp));

        if (!pinOk && !totpOk) {
          challenge.failedAttempts += 1;
          recordSecurityEvent({
            event: '2SV_FAILED',
            actorEmail: user.email,
            actorName: user.name,
            ip,
            status: 'warning',
            detail: 'Incorrect 6-digit Security Code or Authenticator TOTP entered',
          });
          if (challenge.failedAttempts >= 5) {
            delete2FAChallenge(String(challengeToken));
            res.status(429).json({ error: 'Too many invalid 2-step attempts. Please sign in again.' });
            return;
          }
          res.status(401).json({
            error: `Incorrect 6-digit Security Code. (${Math.max(0, 5 - challenge.failedAttempts)} attempts left)`,
          });
          return;
        }
        verifiedMethod = totpOk && !pinOk ? 'Authenticator App TOTP' : 'Unresettable 6-Digit Security Code';
      }

      delete2FAChallenge(String(challengeToken));
      const finalDeviceId = deviceId ? String(deviceId) : challenge.deviceId;
      const finalDeviceLabel = String(deviceLabel || challenge.deviceLabel || 'Verified Workstation');
      if (finalDeviceId && trustDevice) {
        recordOrTrustDevice(user.id, finalDeviceId, finalDeviceLabel, ip, true);
      }

      setUserLastLogin(user.id);
      const { token } = createBearerSession(user, finalDeviceLabel, finalDeviceId);
      const refreshedUser = getUserById(user.id) || user;

      recordSecurityEvent({
        event: recoveryUsed ? 'RECOVERY_CODE_USED' : 'LOGIN_2SV_SUCCESS',
        actorEmail: user.email,
        actorName: user.name,
        ip,
        status: recoveryUsed ? 'warning' : 'success',
        detail: `Verified via ${verifiedMethod} on ${finalDeviceLabel}${challenge.isNewDevice ? ' (New Device Registered)' : ''}`,
      });

      res.json({
        success: true,
        token,
        user: sanitizeUser(refreshedUser),
        verifiedMethod,
        recoveryCodeUsed: recoveryUsed,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || '2-Step verification failed.' });
    }
  });

  app.post('/api/auth/register', (req, res) => {
    try {
      if (!hasAnyAdminAccount() && !getEnvAdminPasscode()) {
        res.status(409).json({ error: 'Please initialize the primary Administrator account first.' });
        return;
      }

      const lockdown = getPanicLockdownState();
      if (lockdown.panicLockdown) {
        res.status(423).json({ error: 'New account registration is disabled during Emergency Lockdown.' });
        return;
      }

      const { name, email, staffId, roleKey = 'kitchen_manager', password, securityPin, pinImmutable = true, deviceId, deviceLabel } = req.body || {};
      if (!name || typeof name !== 'string' || name.trim().length < 2) {
        res.status(400).json({ error: 'Full name is required.' });
        return;
      }
      if (!isValidEmail(email)) {
        res.status(400).json({ error: 'Please enter a valid real email address.' });
        return;
      }
      const pwCheck = validatePasswordStrength(password);
      if (!pwCheck.valid) {
        res.status(400).json({ error: pwCheck.error });
        return;
      }
      const pinCheck = validateSecurityPin(securityPin);
      if (!pinCheck.valid) {
        res.status(400).json({ error: pinCheck.error });
        return;
      }

      if (findUserByIdentifier(email)) {
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }
      if (staffId && findUserByIdentifier(staffId)) {
        res.status(409).json({ error: 'This Staff ID is already assigned.' });
        return;
      }

      const allowedSelfRoles: AccountRole[] = ['kitchen_manager', 'head_chef', 'procurement', 'floor_staff'];
      const safeRole: AccountRole = allowedSelfRoles.includes(roleKey) ? roleKey : 'floor_staff';

      const { user: newUser, recoveryCodes } = createUserAccount({
        name: name.trim(),
        email: email.trim(),
        staffId: typeof staffId === 'string' ? staffId.trim() : undefined,
        roleKey: safeRole,
        password,
        securityPin: pinCheck.cleanPin,
        pinImmutable: pinImmutable !== false,
        isAdmin: false,
      });

      const ip = getClientIp(req);
      if (deviceId) {
        recordOrTrustDevice(newUser.id, String(deviceId), String(deviceLabel || 'Operator Workstation'), ip, true);
      }
      setUserLastLogin(newUser.id);
      const { token } = createBearerSession(newUser, deviceLabel || 'New Operator Session', deviceId);

      recordSecurityEvent({
        event: 'ACCOUNT_REGISTERED',
        actorEmail: newUser.email,
        actorName: newUser.name,
        ip,
        status: 'success',
        detail: `Registered ${newUser.role} (${newUser.staffId}) with ${newUser.pinImmutable ? 'Unresettable' : 'Custom'} 6-Digit Code`,
      });

      res.json({
        success: true,
        token,
        user: sanitizeUser(newUser),
        recoveryCodes,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Registration failed.' });
    }
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const sessions = listUserSessions(user.id, req.authSession!.sessionId);
    const lockdown = getPanicLockdownState();
    res.json({
      success: true,
      user: sanitizeUser(user),
      sessions,
      panicLockdown: lockdown.panicLockdown,
      lockdownReason: lockdown.lockdownReason,
    });
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthenticatedRequest, res) => {
    const token = extractBearer(req);
    revokeSessionByToken(token);
    recordSecurityEvent({
      event: 'LOGOUT',
      actorEmail: req.authUser!.email,
      actorName: req.authUser!.name,
      ip: getClientIp(req),
      status: 'success',
      detail: 'Operator signed out and session token revoked',
    });
    res.json({ success: true });
  });

  app.post('/api/auth/change-password', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const user = req.authUser!;
      const { currentPassword, newPassword } = req.body || {};
      if (!currentPassword || !newPassword) {
        res.status(400).json({ error: 'Current and new passwords are required.' });
        return;
      }

      const envPass = getEnvAdminPasscode();
      const matchesEnv = user.isAdmin && envPass && timingSafeEqualSecret(currentPassword, envPass);
      const matchesStored = verifyPassword(currentPassword, user.passwordHash, user.passwordSalt);
      if (!matchesEnv && !matchesStored) {
        res.status(401).json({ error: 'Current password is incorrect.' });
        return;
      }

      const pwCheck = validatePasswordStrength(newPassword);
      if (!pwCheck.valid) {
        res.status(400).json({ error: pwCheck.error });
        return;
      }

      updateUserPassword(user.id, newPassword);
      const revoked = revokeOtherSessions(user.id, req.authSession!.sessionId);

      recordSecurityEvent({
        event: 'PASSWORD_CHANGED',
        actorEmail: user.email,
        actorName: user.name,
        ip: getClientIp(req),
        status: 'success',
        detail: `Password rotated (${revoked} other session(s) revoked)`,
      });

      res.json({ success: true, revokedOtherSessions: revoked });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Password update failed.' });
    }
  });

  // Configure / Lock 6-Digit Security Code (Strictly unresettable once pinImmutable=true)
  app.post('/api/auth/2fa/pin', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const { currentPassword, newPin, recoveryCode, immutable = true } = req.body || {};

    const envPass = getEnvAdminPasscode();
    const matchesEnv = user.isAdmin && envPass && timingSafeEqualSecret(String(currentPassword || ''), envPass);
    const matchesStored = currentPassword && verifyPassword(String(currentPassword), user.passwordHash, user.passwordSalt);
    if (!matchesEnv && !matchesStored) {
      res.status(401).json({ error: 'Current account password is required.' });
      return;
    }

    if (user.securityPinHash && user.pinImmutable) {
      // Strictly locked: can only be changed if the user explicitly consumes a single-use Emergency Recovery Code
      if (!recoveryCode || !consumeRecoveryCode(user.id, String(recoveryCode))) {
        res.status(403).json({
          error: 'Your 6-digit Security Code is permanently locked as Unresettable.',
        });
        return;
      }
    }

    const pinCheck = validateSecurityPin(String(newPin || ''));
    if (!pinCheck.valid) {
      res.status(400).json({ error: pinCheck.error });
      return;
    }

    setUserSecurityPin(user.id, pinCheck.cleanPin, Boolean(immutable));
    const updated = getUserById(user.id) || user;

    recordSecurityEvent({
      event: 'SECURITY_PIN_SET',
      actorEmail: user.email,
      actorName: user.name,
      ip: getClientIp(req),
      status: 'success',
      detail: updated.pinImmutable
        ? 'Unresettable 6-digit Security Code locked to profile'
        : 'Custom 6-digit Security Code configured',
    });

    res.json({ success: true, user: sanitizeUser(updated) });
  });

  // Toggle Strict Dual-Factor Mode (Require BOTH Unresettable 6-Digit PIN AND Authenticator TOTP)
  app.post('/api/auth/2fa/strict-mode', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const { enabled, password } = req.body || {};
    if (!password || !verifyPassword(String(password), user.passwordHash, user.passwordSalt)) {
      res.status(401).json({ error: 'Account password is required to modify dual-factor policy.' });
      return;
    }
    const wantEnable = Boolean(enabled);
    if (wantEnable && (!user.securityPinHash || !user.twoFactorEnabled || !user.totpSecret)) {
      res.status(400).json({
        error: 'Enable both a 6-digit Security Code and Authenticator App (TOTP) before activating Strict Dual-Factor Mode.',
      });
      return;
    }
    user.strictDualFactor = wantEnable;
    saveUserRecord(user);

    recordSecurityEvent({
      event: 'STRICT_DUAL_FACTOR_UPDATED',
      actorEmail: user.email,
      actorName: user.name,
      ip: getClientIp(req),
      status: 'success',
      detail: wantEnable
        ? 'Activated Strict Dual-Factor 2SV (6-Digit PIN + TOTP both required)'
        : 'Switched back to flexible 2SV mode',
    });

    res.json({ success: true, user: sanitizeUser(user) });
  });

  // Regenerate 8 Single-Use Emergency Recovery Codes (requires Password + current 6-Digit PIN or TOTP)
  app.post('/api/auth/recovery-codes/regenerate', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const { password, verificationCode } = req.body || {};
    if (!password || !verifyPassword(String(password), user.passwordHash, user.passwordSalt)) {
      res.status(401).json({ error: 'Account password is required.' });
      return;
    }

    const hasPin = Boolean(user.securityPinHash && user.securityPinSalt);
    const hasTotp = Boolean(user.twoFactorEnabled && user.totpSecret);
    if (hasPin || hasTotp) {
      const pinOk = hasPin && verifyUserSecurityPin(user, String(verificationCode || ''));
      const totpOk = Boolean(hasTotp && user.totpSecret && verifyTotpCode(user.totpSecret, String(verificationCode || '')));
      if (!pinOk && !totpOk) {
        res.status(401).json({ error: 'Enter your current 6-digit Security Code or Authenticator code.' });
        return;
      }
    }

    const recoveryCodes = regenerateUserRecoveryCodes(user.id);
    const updated = getUserById(user.id) || user;

    recordSecurityEvent({
      event: 'RECOVERY_CODES_REGENERATED',
      actorEmail: user.email,
      actorName: user.name,
      ip: getClientIp(req),
      status: 'warning',
      detail: 'Generated fresh batch of 8 single-use emergency recovery codes (previous codes invalidated)',
    });

    res.json({ success: true, recoveryCodes, user: sanitizeUser(updated) });
  });

  app.post('/api/auth/2fa/setup', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const secret = generateTotpSecret();
    user.pendingTotpSecret = secret;
    saveUserRecord(user);
    res.json({
      success: true,
      secret,
      otpauthUri: buildOtpAuthUri(user.email, secret),
    });
  });

  app.post('/api/auth/2fa/enable', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const { code } = req.body || {};
    if (!user.pendingTotpSecret) {
      res.status(400).json({ error: 'Start 2FA setup first before verifying.' });
      return;
    }
    if (!verifyTotpCode(user.pendingTotpSecret, String(code || ''))) {
      res.status(401).json({ error: 'Invalid 6-digit authenticator code. Try again.' });
      return;
    }
    user.totpSecret = user.pendingTotpSecret;
    user.pendingTotpSecret = undefined;
    user.twoFactorEnabled = true;
    saveUserRecord(user);

    recordSecurityEvent({
      event: '2FA_ENABLED',
      actorEmail: user.email,
      actorName: user.name,
      ip: getClientIp(req),
      status: 'success',
      detail: 'Authenticator App TOTP 2FA activated',
    });

    res.json({ success: true, user: sanitizeUser(user) });
  });

  app.post('/api/auth/2fa/disable', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const { password, code } = req.body || {};
    if (!password || !verifyPassword(String(password), user.passwordHash, user.passwordSalt)) {
      res.status(401).json({ error: 'Account password is required to disable Authenticator 2FA.' });
      return;
    }
    if (user.twoFactorEnabled && user.totpSecret && !verifyTotpCode(user.totpSecret, String(code || ''))) {
      res.status(401).json({ error: 'Enter a valid 6-digit authenticator code to disable TOTP.' });
      return;
    }
    user.twoFactorEnabled = false;
    user.strictDualFactor = false;
    user.totpSecret = undefined;
    user.pendingTotpSecret = undefined;
    saveUserRecord(user);

    recordSecurityEvent({
      event: '2FA_DISABLED',
      actorEmail: user.email,
      actorName: user.name,
      ip: getClientIp(req),
      status: 'warning',
      detail: 'Authenticator App TOTP 2FA disabled (6-digit Security Code remains active)',
    });

    res.json({ success: true, user: sanitizeUser(user) });
  });

  app.delete('/api/auth/trusted-devices/:deviceId', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const targetDeviceId = String(req.params.deviceId || '').trim();
    const removed = removeTrustedDevice(user.id, targetDeviceId);
    if (!removed) {
      res.status(404).json({ error: 'Trusted workstation record not found.' });
      return;
    }
    const updated = getUserById(user.id) || user;
    recordSecurityEvent({
      event: 'TRUSTED_DEVICE_REMOVED',
      actorEmail: user.email,
      actorName: user.name,
      ip: getClientIp(req),
      status: 'warning',
      detail: `Revoked trusted device (${targetDeviceId.slice(0, 12)}…)`,
    });
    res.json({ success: true, user: sanitizeUser(updated) });
  });

  app.post('/api/auth/panic-lockdown', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const { enabled, password, reason } = req.body || {};
    const user = req.authUser!;
    if (!password || !verifyPassword(String(password), user.passwordHash, user.passwordSalt)) {
      res.status(401).json({ error: 'Administrator password required to toggle Emergency Lockdown.' });
      return;
    }
    const enableLockdown = Boolean(enabled);
    const revokedSessions = setPanicLockdownState(enableLockdown, reason);
    recordSecurityEvent({
      event: enableLockdown ? 'PANIC_LOCKDOWN_ENABLED' : 'PANIC_LOCKDOWN_LIFTED',
      actorEmail: user.email,
      actorName: user.name,
      ip: getClientIp(req),
      status: enableLockdown ? 'blocked' : 'success',
      detail: enableLockdown
        ? `Emergency Lockdown engaged (${revokedSessions} staff session(s) terminated)`
        : 'Emergency Lockdown lifted by Administrator',
    });
    const state = getPanicLockdownState();
    res.json({
      success: true,
      panicLockdown: state.panicLockdown,
      lockdownReason: state.lockdownReason,
      revokedSessions,
    });
  });

  app.post('/api/auth/sessions/revoke-others', requireAuth, (req: AuthenticatedRequest, res) => {
    const count = revokeOtherSessions(req.authUser!.id, req.authSession!.sessionId);
    recordSecurityEvent({
      event: 'SESSIONS_REVOKED',
      actorEmail: req.authUser!.email,
      actorName: req.authUser!.name,
      ip: getClientIp(req),
      status: 'success',
      detail: `Signed out ${count} other active session(s)`,
    });
    res.json({
      success: true,
      revokedCount: count,
      sessions: listUserSessions(req.authUser!.id, req.authSession!.sessionId),
    });
  });

  app.get('/api/auth/security-log', requireAuth, (req: AuthenticatedRequest, res) => {
    const all = getSecurityAuditLog(50);
    const logs = req.authUser!.isAdmin
      ? all
      : all.filter((e) => e.actorEmail === req.authUser!.email.toLowerCase());
    res.json({ success: true, logs });
  });

  app.get('/api/auth/accounts', requireAuth, (req: AuthenticatedRequest, res) => {
    const accounts = req.authUser!.isAdmin ? listAllSafeUsers() : [sanitizeUser(req.authUser!)];
    res.json({ success: true, accounts });
  });

  app.post('/api/auth/accounts', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    try {
      const { name, email, staffId, roleKey = 'kitchen_manager', password, securityPin, pinImmutable = true } = req.body || {};
      if (!name || typeof name !== 'string' || name.trim().length < 2) {
        res.status(400).json({ error: 'Operator name is required.' });
        return;
      }
      if (!isValidEmail(email)) {
        res.status(400).json({ error: 'Valid official email is required.' });
        return;
      }
      const pwCheck = validatePasswordStrength(password);
      if (!pwCheck.valid) {
        res.status(400).json({ error: pwCheck.error });
        return;
      }

      let finalPin = '';
      if (securityPin !== undefined && String(securityPin).trim() !== '') {
        const pinCheck = validateSecurityPin(String(securityPin));
        if (!pinCheck.valid) {
          res.status(400).json({ error: pinCheck.error });
          return;
        }
        finalPin = pinCheck.cleanPin;
      } else {
        finalPin = generateRandomStrongPin();
      }

      if (findUserByIdentifier(email)) {
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }

      const validRoles: AccountRole[] = ['kitchen_manager', 'head_chef', 'procurement', 'floor_staff'];
      const safeRole: AccountRole = validRoles.includes(roleKey) ? roleKey : 'floor_staff';

      const { user: created, recoveryCodes } = createUserAccount({
        name: name.trim(),
        email: email.trim(),
        staffId: typeof staffId === 'string' ? staffId.trim() : undefined,
        roleKey: safeRole,
        password,
        securityPin: finalPin,
        pinImmutable: pinImmutable !== false,
        isAdmin: false,
      });

      recordSecurityEvent({
        event: 'STAFF_PROVISIONED',
        actorEmail: req.authUser!.email,
        actorName: req.authUser!.name,
        ip: getClientIp(req),
        status: 'success',
        detail: `Provisioned staff account ${created.email} (${created.staffId}) with locked 6-Digit 2SV PIN`,
      });

      res.json({
        success: true,
        account: sanitizeUser(created),
        assignedPin: securityPin ? undefined : finalPin,
        recoveryCodes,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to add staff account.' });
    }
  });

  app.delete('/api/auth/accounts/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const targetId = String(req.params.id || '').trim();
    const target = getUserById(targetId);
    if (!target) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const isSelf = req.authUser!.id === targetId;
    if (!isSelf && !req.authUser!.isAdmin) {
      res.status(403).json({ error: 'Only an Administrator can remove another staff account.' });
      return;
    }

    if (target.isAdmin) {
      const adminCount = listAllSafeUsers().filter((u) => u.isAdmin).length;
      if (adminCount <= 1) {
        res.status(400).json({ error: 'Cannot delete the sole workspace Administrator account.' });
        return;
      }
    }

    deleteUserAccount(targetId);
    recordSecurityEvent({
      event: 'ACCOUNT_DELETED',
      actorEmail: req.authUser!.email,
      actorName: req.authUser!.name,
      ip: getClientIp(req),
      status: 'warning',
      detail: `Removed staff account ${target.email} (${target.staffId})`,
    });

    res.json({ success: true });
  });

  // Get Live Inventory (Authenticated)
  app.get('/api/inventory', requireAuth, (_req, res) => {
    res.json({
      inventory: Array.from(serverInventory.values()),
      timestamp: Date.now(),
    });
  });

  // Sync Inventory from Front-End (Authenticated)
  app.post('/api/inventory/sync', requireAuth, (req, res) => {
    const items = req.body?.inventory;
    if (Array.isArray(items)) {
      for (const item of items) {
        if (item && item.sku) {
          const key = item.sku.toUpperCase();
          const existing = serverInventory.get(key);
          if (existing) {
            serverInventory.set(key, { ...existing, ...item });
          } else {
            serverInventory.set(key, item);
          }
        }
      }
      saveInventoryToDisk();
    }
    res.json({ success: true, count: serverInventory.size });
  });

  // Generic Real-Time Inventory Updation (Authenticated)
  app.post('/api/inventory/update', requireAuth, (req, res) => {
    try {
      const { sku, addedQty = 0, newStock: customNewStock, mode = 'add' } = req.body;
      if (!sku) {
        res.status(400).json({ error: 'SKU is required' });
        return;
      }
      const searchKey = sku.trim().toUpperCase();
      let matchedItem = serverInventory.get(searchKey);
      if (!matchedItem) {
        for (const item of serverInventory.values()) {
          if (item.sku.toUpperCase() === searchKey) {
            matchedItem = item;
            break;
          }
        }
      }

      if (!matchedItem) {
        res.status(404).json({ error: 'Item not found in warehouse inventory' });
        return;
      }

      const prevStock = matchedItem.currentStock;
      let finalNewStock = prevStock;
      let delta = Number(addedQty) || 0;

      if (customNewStock !== undefined && customNewStock !== null && !isNaN(Number(customNewStock))) {
        finalNewStock = Math.max(0, Number(customNewStock));
        delta = finalNewStock - prevStock;
      } else if (mode === 'set') {
        finalNewStock = Math.max(0, delta);
        delta = finalNewStock - prevStock;
      } else {
        finalNewStock = Math.max(0, prevStock + delta);
      }

      matchedItem.currentStock = finalNewStock;
      const pct = (finalNewStock / (matchedItem.maxStock || 100)) * 100;
      if (pct <= 20) matchedItem.status = 'CRITICAL';
      else if (pct <= 40) matchedItem.status = 'LOW';
      else if (pct >= 95) matchedItem.status = 'FULL';
      else matchedItem.status = 'OPTIMAL';

      serverInventory.set(matchedItem.sku, matchedItem);
      saveInventoryToDisk();

      res.json({
        success: true,
        item: matchedItem,
        message: `Updated stock of ${matchedItem.name} to ${finalNewStock} ${matchedItem.unit}`,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Inventory update failed' });
    }
  });

  // Batch Inventory Replenishment (Authenticated)
  app.post('/api/inventory/batch-update', requireAuth, (req, res) => {
    try {
      const { items } = req.body;
      if (!Array.isArray(items) || items.length === 0) {
        res.status(400).json({ error: 'Items array is required' });
        return;
      }

      const updatedItems: InventoryItemDTO[] = [];

      for (const it of items) {
        if (!it || !it.sku) continue;
        const searchKey = it.sku.trim().toUpperCase();
        let matched = serverInventory.get(searchKey);
        if (!matched) {
          for (const item of serverInventory.values()) {
            if (item.sku.toUpperCase() === searchKey) {
              matched = item;
              break;
            }
          }
        }
        if (matched) {
          const prev = matched.currentStock;
          const addVal = Number(it.quantity) || 0;
          const newStk = Math.max(0, prev + addVal);
          matched.currentStock = newStk;
          const pct = (newStk / (matched.maxStock || 100)) * 100;
          if (pct <= 20) matched.status = 'CRITICAL';
          else if (pct <= 40) matched.status = 'LOW';
          else if (pct >= 95) matched.status = 'FULL';
          else matched.status = 'OPTIMAL';

          serverInventory.set(matched.sku, matched);
          updatedItems.push(matched);
        }
      }

      saveInventoryToDisk();

      res.json({
        success: true,
        updatedCount: updatedItems.length,
        items: updatedItems,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Batch update failed' });
    }
  });

  // Delete a single item by SKU or ID (Manager/Admin RBAC)
  app.delete('/api/inventory/:sku', requireAuth, requireManagerOrAdmin, (req, res) => {
    try {
      const skuParam = req.params.sku?.trim().toUpperCase();
      if (!skuParam) {
        res.status(400).json({ error: 'SKU is required.' });
        return;
      }

      let matchedItem: InventoryItemDTO | undefined;
      let matchedKey = skuParam;
      for (const [key, item] of serverInventory.entries()) {
        if (key.toUpperCase() === skuParam || item.sku.toUpperCase() === skuParam || item.id === req.params.sku) {
          matchedItem = item;
          matchedKey = key;
          break;
        }
      }

      if (matchedItem) {
        serverInventory.delete(matchedKey);
        serverInventory.delete(matchedItem.sku);
        saveInventoryToDisk();

        const eventId = (req.body && req.body.eventId) || `del-${matchedItem.sku}-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;

        res.json({
          success: true,
          message: `Successfully removed "${matchedItem.name}" (${matchedItem.sku}) from inventory.`,
          item: matchedItem,
          eventId,
        });
      } else {
        res.status(404).json({ error: `Item with SKU "${skuParam}" not found in inventory.` });
      }
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to delete item.' });
    }
  });

  // POST alias for single item deletion (Manager/Admin RBAC)
  app.post('/api/inventory/delete', requireAuth, requireManagerOrAdmin, (req, res) => {
    try {
      const { sku, id } = req.body;
      const target = (sku || id || '').trim().toUpperCase();
      if (!target) {
        res.status(400).json({ error: 'SKU or item ID is required.' });
        return;
      }

      let matchedItem: InventoryItemDTO | undefined;
      let matchedKey = target;
      for (const [key, item] of serverInventory.entries()) {
        if (key.toUpperCase() === target || item.sku.toUpperCase() === target || item.id === sku || item.id === id) {
          matchedItem = item;
          matchedKey = key;
          break;
        }
      }

      if (matchedItem) {
        serverInventory.delete(matchedKey);
        serverInventory.delete(matchedItem.sku);
        saveInventoryToDisk();

        const eventId = (req.body && req.body.eventId) || `del-${matchedItem.sku}-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;

        res.json({
          success: true,
          message: `Successfully removed "${matchedItem.name}" (${matchedItem.sku}) from inventory.`,
          item: matchedItem,
          eventId,
        });
      } else {
        res.status(404).json({ error: `Item "${target}" not found in inventory.` });
      }
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to delete item.' });
    }
  });

  // Batch delete items (Manager/Admin RBAC)
  app.post('/api/inventory/batch-delete', requireAuth, requireManagerOrAdmin, (req, res) => {
    try {
      const { skus, ids } = req.body;
      const targets = Array.isArray(skus) ? skus : Array.isArray(ids) ? ids : [];
      if (targets.length === 0) {
        res.status(400).json({ error: 'List of SKUs or IDs is required.' });
        return;
      }

      const deletedItems: InventoryItemDTO[] = [];
      const normalizedTargets = new Set(targets.map((t: string) => String(t).trim().toUpperCase()));

      for (const [key, item] of Array.from(serverInventory.entries())) {
        if (
          normalizedTargets.has(key.toUpperCase()) ||
          normalizedTargets.has(item.sku.toUpperCase()) ||
          normalizedTargets.has(item.id.toUpperCase())
        ) {
          serverInventory.delete(key);
          serverInventory.delete(item.sku);
          deletedItems.push(item);
        }
      }

      saveInventoryToDisk();

      const eventId = (req.body && req.body.eventId) || `bdel-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;

      res.json({
        success: true,
        deletedCount: deletedItems.length,
        items: deletedItems,
        eventId,
        message: `Successfully removed ${deletedItems.length} items from inventory.`,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to batch delete items.' });
    }
  });

  // Real-Time Product Addition Endpoint (Authenticated)
  app.post('/api/products/add', requireAuth, (req, res) => {
    try {
      const payload = req.body?.product ? req.body.product : req.body;
      const {
        name,
        sku,
        barcode,
        category = 'Pantry',
        currentStock = 20,
        maxStock = 100,
        reorderPoint,
        unit = 'units',
        price = 199,
        location = 'Zone A-01',
        expiryDate = '2027-12-31',
        imageUrl,
      } = payload || {};

      if (!name || typeof name !== 'string' || !name.trim()) {
        res.status(400).json({ error: 'Product name is required.' });
        return;
      }

      const finalSku = (sku || `SKU-${Date.now().toString().slice(-6)}`).trim().toUpperCase();
      const stockNum = Math.max(0, Number(currentStock) || 0);
      const maxNum = Math.max(stockNum || 1, Number(maxStock) || 100);
      const priceNum = Math.max(0, Number(price) || 100);

      let status: 'FULL' | 'OPTIMAL' | 'LOW' | 'REORDER' | 'CRITICAL' = 'OPTIMAL';
      const pct = (stockNum / maxNum) * 100;
      if (pct <= 20) status = 'CRITICAL';
      else if (pct <= 40) status = 'LOW';
      else if (pct >= 95) status = 'FULL';

      const fallbackImages: Record<string, string> = {
        Pantry: 'https://images.unsplash.com/photo-1586528116311-ad8dd3c8310d?auto=format&fit=crop&q=80&w=300&h=300',
        Dairy: 'https://images.unsplash.com/photo-1550583724-b2692b85b150?auto=format&fit=crop&q=80&w=300&h=300',
        Spices: 'https://images.unsplash.com/photo-1596040033229-a9821ebd058d?auto=format&fit=crop&q=80&w=300&h=300',
        'Dry Goods': 'https://images.unsplash.com/photo-1586201375761-83865001e31c?auto=format&fit=crop&q=80&w=300&h=300',
        Beverages: 'https://images.unsplash.com/photo-1559056199-641a0ac8b55e?auto=format&fit=crop&q=80&w=300&h=300',
      };

      const newProduct: InventoryItemDTO = {
        id: payload?.id || `item-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        name: name.trim(),
        sku: finalSku,
        barcode: barcode ? String(barcode).trim() : finalSku,
        category,
        currentStock: stockNum,
        maxStock: maxNum,
        reorderPoint: reorderPoint !== undefined ? Number(reorderPoint) : Math.max(1, Math.round(maxNum * 0.25)),
        unit: unit || 'units',
        price: priceNum,
        location: location || 'Zone A-01',
        expiryDate: expiryDate || '2027-12-31',
        status,
        imageUrl: imageUrl || fallbackImages[category] || fallbackImages['Pantry'],
      };

      serverInventory.set(finalSku, newProduct);
      saveInventoryToDisk();

      broadcastWsEvent({
        type: 'inventory:product_added',
        eventId: `prod-${finalSku}-${Date.now()}`,
        product: newProduct,
        deviceName: req.body?.device || 'Dashboard',
        timestamp: Date.now(),
      });

      res.json({
        success: true,
        message: `Successfully added "${newProduct.name}" (${newProduct.sku}) to warehouse catalog!`,
        product: newProduct,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to add new product.' });
    }
  });

  // ============================================================================
  // MOBILE OPERATOR QR PAIRING -> 6-DIGIT SERIAL VERIFICATION -> LIVE BARCODE SCAN
  // ============================================================================

  // Helper: Check if the transformed ais-pre-* public URL is published & accessible without Google auth redirects
  async function checkSharedUrlReachable(sharedOrigin: string, activeOrigin: string): Promise<boolean> {
    if (!sharedOrigin) return false;
    if (sharedOrigin === activeOrigin) {
      return !activeOrigin.includes('ais-dev-');
    }
    try {
      const parsed = new URL(sharedOrigin);
      if (!/^ais-pre-[a-z0-9-]+\.run\.app$/i.test(parsed.hostname)) {
        return false;
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2500);
      const resp = await fetch(sharedOrigin, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (resp.status >= 200 && resp.status < 300) {
        return true;
      }
      if (resp.status >= 300 && resp.status < 400) {
        const loc = (resp.headers.get('location') || '').toLowerCase();
        if (
          loc.includes('aistudio.google.com') ||
          loc.includes('accounts.google.com') ||
          loc.includes('__cookie_check')
        ) {
          return false;
        }
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  function resolveOriginsFromRequest(req: express.Request, bodyOrigin?: string) {
    const cleanBodyOrigin = typeof bodyOrigin === 'string' ? bodyOrigin.trim() : '';
    const forwardedHost = req.get('x-forwarded-host') || req.get('host');
    const forwardedProto = req.get('x-forwarded-proto') || req.protocol || 'https';
    const fallbackOrigin = forwardedHost ? `${forwardedProto}://${forwardedHost}` : `http://localhost:${PORT}`;
    const resolvedOrigin = (cleanBodyOrigin || fallbackOrigin).replace(/\/+$/, '');
    const isDevPreview = resolvedOrigin.includes('ais-dev-');
    const sharedOrigin = isDevPreview
      ? resolvedOrigin.replace('ais-dev-', 'ais-pre-')
      : resolvedOrigin;
    return { resolvedOrigin, sharedOrigin, isDevPreview };
  }

  // Live reachability probe for Public Link status (Authenticated)
  app.get('/api/mobile/reachability', requireAuth, async (req, res) => {
    try {
      const originQuery = typeof req.query.origin === 'string' ? req.query.origin : '';
      const { resolvedOrigin, sharedOrigin, isDevPreview } = resolveOriginsFromRequest(req, originQuery);
      const sharedReachable = await checkSharedUrlReachable(sharedOrigin, resolvedOrigin);
      res.json({
        success: true,
        isDevPreview,
        activeBaseUrl: resolvedOrigin,
        sharedBaseUrl: sharedOrigin,
        sharedReachable,
      });
    } catch (err: any) {
      res.status(500).json({ success: false, sharedReachable: false, error: err.message });
    }
  });

  // 1. Create a new PC Pairing Session (Authenticated)
  app.post('/api/mobile/session/create', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const sessionId = generateSessionId();
      const pairingCode = generateSixDigitCode();
      const now = Date.now();
      const expiresAt = now + 30 * 60 * 1000;

      const { resolvedOrigin, sharedOrigin, isDevPreview } = resolveOriginsFromRequest(req, req.body?.origin);

      const qrUrl = `${resolvedOrigin}/?mobile_pair=1&sid=${encodeURIComponent(sessionId)}`;
      const sharedUrl = `${sharedOrigin}/?mobile_pair=1&sid=${encodeURIComponent(sessionId)}`;
      const sharedReachable = await checkSharedUrlReachable(sharedOrigin, resolvedOrigin);

      const session: MobilePairingSession = {
        sessionId,
        pairingCode,
        status: 'waiting_qr',
        createdAt: now,
        expiresAt,
        failedAttempts: 0,
        scansCount: 0,
      };
      mobileSessions.set(sessionId, session);
      saveMobileSessionsToDisk();

      recordSecurityEvent({
        event: 'MOBILE_SESSION_CREATED',
        actorEmail: req.authUser!.email,
        actorName: req.authUser!.name,
        ip: getClientIp(req),
        status: 'success',
        detail: `Created mobile pairing QR session ${sessionId}`,
      });

      res.json({
        success: true,
        sessionId,
        pairingCode,
        status: session.status,
        qrUrl,
        sharedUrl,
        activeBaseUrl: resolvedOrigin,
        sharedBaseUrl: sharedOrigin,
        isDevPreview,
        sharedReachable,
        expiresAt,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to create mobile pairing session' });
    }
  });

  // 2. Regenerate 6-digit code for an existing PC pairing session (Authenticated)
  app.post('/api/mobile/session/:sessionId/regenerate', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const sessionId = String(req.params.sessionId || '').trim().toUpperCase();
      const session = mobileSessions.get(sessionId);
      if (!session) {
        res.status(404).json({ error: 'Pairing session not found' });
        return;
      }

      session.pairingCode = generateSixDigitCode();
      session.status = 'waiting_qr';
      session.failedAttempts = 0;
      session.deviceToken = undefined;
      session.deviceName = undefined;
      session.pairedAt = undefined;
      session.qrScannedAt = undefined;
      session.expiresAt = Date.now() + 30 * 60 * 1000;
      saveMobileSessionsToDisk();

      broadcastWsEvent({
        type: 'session:reset',
        sessionId,
        status: session.status,
        timestamp: Date.now(),
      }, sessionId);

      recordSecurityEvent({
        event: 'MOBILE_CODE_REGENERATED',
        actorEmail: req.authUser!.email,
        actorName: req.authUser!.name,
        ip: getClientIp(req),
        status: 'success',
        detail: `Regenerated 6-digit code for session ${sessionId}`,
      });

      res.json({
        success: true,
        sessionId,
        pairingCode: session.pairingCode,
        status: session.status,
        expiresAt: session.expiresAt,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to regenerate code' });
    }
  });

  // 3. Inspect pairing session status (Never exposes pairingCode to mobile!)
  app.get('/api/mobile/session/:sessionId', (req, res) => {
    const sessionId = String(req.params.sessionId || '').trim().toUpperCase();
    const session = mobileSessions.get(sessionId);
    if (!session) {
      res.status(404).json({ error: 'Pairing session not found or expired' });
      return;
    }
    if (Date.now() > session.expiresAt && session.status !== 'paired') {
      res.status(410).json({ error: 'Pairing session has expired. Please refresh the QR code on PC.' });
      return;
    }

    res.json({
      success: true,
      sessionId: session.sessionId,
      status: session.status,
      deviceName: session.deviceName,
      scansCount: session.scansCount,
      lastScan: session.lastScan,
      expiresAt: session.expiresAt,
    });
  });

  // 4. Mobile scans PC QR code -> notifies PC immediately & prompts mobile for 6-digit serial
  app.post('/api/mobile/session/:sessionId/qr-scanned', (req, res) => {
    try {
      const sessionId = String(req.params.sessionId || '').trim().toUpperCase();
      const session = mobileSessions.get(sessionId);
      if (!session) {
        res.status(404).json({ error: 'Pairing session not found or expired. Re-scan QR from PC.' });
        return;
      }
      if (Date.now() > session.expiresAt && session.status !== 'paired') {
        res.status(410).json({ error: 'QR session expired. Generate a fresh QR code on PC.' });
        return;
      }

      if (session.status === 'waiting_qr') {
        session.status = 'qr_scanned';
        session.qrScannedAt = Date.now();
        saveMobileSessionsToDisk();
        broadcastWsEvent({
          type: 'session:qr_scanned',
          sessionId,
          status: session.status,
          timestamp: session.qrScannedAt,
        }, sessionId);
      }

      res.json({
        success: true,
        sessionId: session.sessionId,
        status: session.status,
        message: 'QR verified. Enter the 6-digit serial code shown on the Main PC.',
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'QR scan check failed' });
    }
  });

  // 5. Mobile enters the 6-digit code shown on Main PC -> server verifies exact match
  app.post('/api/mobile/session/verify', (req, res) => {
    try {
      const { sessionId: rawSessionId, code, deviceName = 'Mobile Barcode Scanner' } = req.body || {};
      if (!rawSessionId || !code) {
        res.status(400).json({ error: 'Session ID and 6-digit serial code are required.' });
        return;
      }

      const sessionId = String(rawSessionId).trim().toUpperCase();
      const session = mobileSessions.get(sessionId);
      if (!session) {
        res.status(404).json({ error: 'Pairing session not found. Please scan the PC QR code again.' });
        return;
      }

      if (Date.now() > session.expiresAt && session.status !== 'paired') {
        res.status(410).json({ error: 'Pairing session expired. Refresh the QR code on PC.' });
        return;
      }

      if (session.failedAttempts >= 10) {
        res.status(429).json({ error: 'Too many incorrect attempts. Generate a new 6-digit code on the PC.' });
        return;
      }

      const enteredCode = String(code).replace(/\D/g, '').trim();
      if (enteredCode.length !== 6 || enteredCode !== session.pairingCode) {
        session.failedAttempts += 1;
        saveMobileSessionsToDisk();
        res.status(401).json({
          success: false,
          error: '6-digit serial code does not match the code shown on the Main PC.',
          remainingAttempts: Math.max(0, 10 - session.failedAttempts),
        });
        return;
      }

      // Exact 6-digit serial code match! Unlock mobile scanner & link to PC live
      session.status = 'paired';
      session.pairedAt = Date.now();
      session.expiresAt = Date.now() + 8 * 60 * 60 * 1000; // 8-hour active shift once paired
      session.failedAttempts = 0;
      session.deviceName = String(deviceName).trim() || 'Mobile Barcode Scanner';
      session.deviceToken = crypto.randomBytes(16).toString('hex');
      saveMobileSessionsToDisk();

      broadcastWsEvent({
        type: 'session:paired',
        sessionId: session.sessionId,
        status: session.status,
        deviceName: session.deviceName,
        pairedAt: session.pairedAt,
      }, session.sessionId);

      recordSecurityEvent({
        event: 'MOBILE_PAIRED',
        actorEmail: session.sessionId,
        actorName: session.deviceName,
        ip: getClientIp(req),
        status: 'success',
        detail: `Mobile scanner paired via 6-digit PC serial (${session.sessionId})`,
      });

      res.json({
        success: true,
        status: session.status,
        sessionId: session.sessionId,
        deviceToken: session.deviceToken,
        deviceName: session.deviceName,
        inventory: Array.from(serverInventory.values()),
        message: '6-digit serial verified! Mobile phone is now linked as a live barcode scanner.',
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Verification failed' });
    }
  });

  // 6. Unpair mobile scanner cleanly (Requires PC Bearer token OR matching paired mobile deviceToken)
  app.post('/api/mobile/session/unpair', (req, res) => {
    try {
      const sessionId = String(req.body?.sessionId || '').trim().toUpperCase();
      const deviceToken = String(req.body?.deviceToken || req.get('x-mobile-token') || '').trim();
      const bearer = verifyBearerToken(extractBearer(req));
      const session = sessionId ? mobileSessions.get(sessionId) : undefined;

      const authorizedMobile = Boolean(
        session &&
          session.deviceToken &&
          deviceToken &&
          timingSafeEqualSecret(deviceToken, session.deviceToken)
      );

      if (!bearer && !authorizedMobile) {
        res.status(401).json({ error: 'Authorization required to unpair scanner.' });
        return;
      }

      if (sessionId && session) {
        session.status = 'waiting_qr';
        session.deviceToken = undefined;
        session.deviceName = undefined;
        session.pairingCode = generateSixDigitCode();
        saveMobileSessionsToDisk();

        broadcastWsEvent({
          type: 'session:unpaired',
          sessionId,
          timestamp: Date.now(),
        }, sessionId);
      }
      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Unpair failed' });
    }
  });

  // Scoped Mobile Inventory Snapshot (Requires paired sessionId + X-Mobile-Token)
  app.get('/api/mobile/inventory', (req, res) => {
    const sid = String(req.query.sessionId || '').trim().toUpperCase();
    const token = String(req.get('x-mobile-token') || '').trim();
    const session = sid ? mobileSessions.get(sid) : undefined;
    if (
      !session ||
      session.status !== 'paired' ||
      !session.deviceToken ||
      !timingSafeEqualSecret(token, session.deviceToken)
    ) {
      res.status(401).json({ error: 'Paired mobile credentials required.' });
      return;
    }
    res.json({
      success: true,
      inventory: Array.from(serverInventory.values()),
      timestamp: Date.now(),
    });
  });

  // 7. Mobile Barcode Scan -> Atomically updates live inventory & broadcasts to Main PC via WebSocket
  app.post('/api/mobile/scan', (req, res) => {
    try {
      const { sessionId: rawSessionId, deviceToken, barcode, quantity = 1, mode = 'add' } = req.body || {};
      if (!rawSessionId || !deviceToken) {
        res.status(401).json({ error: 'Paired session credentials are required.' });
        return;
      }

      const session = mobileSessions.get(String(rawSessionId).trim().toUpperCase());
      if (
        !session ||
        session.status !== 'paired' ||
        !session.deviceToken ||
        !timingSafeEqualSecret(String(deviceToken), session.deviceToken)
      ) {
        res.status(401).json({ error: 'Scanner session is not authorized or has been disconnected.' });
        return;
      }

      const rawCode = String(barcode || '').trim();
      if (!rawCode) {
        res.status(400).json({ error: 'Barcode or SKU value is required.' });
        return;
      }

      const searchUpper = rawCode.toUpperCase();
      let matchedItem: InventoryItemDTO | undefined;
      for (const item of serverInventory.values()) {
        if (
          item.sku.toUpperCase() === searchUpper ||
          (item.barcode && item.barcode.trim().toUpperCase() === searchUpper)
        ) {
          matchedItem = item;
          break;
        }
      }

      if (!matchedItem) {
        res.json({
          success: true,
          notFound: true,
          barcode: rawCode,
          message: `No catalog item matched barcode "${rawCode}".`,
        });
        return;
      }

      const prevStock = matchedItem.currentStock;
      const qtyNum = Math.abs(Number(quantity) || 1);
      let newStock = prevStock;
      let delta = qtyNum;

      if (mode === 'set') {
        newStock = Math.max(0, Math.round(Number(quantity) || 0));
        delta = newStock - prevStock;
      } else if (mode === 'deduct') {
        newStock = Math.max(0, prevStock - qtyNum);
        delta = newStock - prevStock;
      } else {
        newStock = prevStock + qtyNum;
        delta = qtyNum;
      }

      matchedItem.currentStock = newStock;
      const pct = (newStock / (matchedItem.maxStock || 100)) * 100;
      if (newStock === 0) matchedItem.status = 'CRITICAL';
      else if (pct <= 20) matchedItem.status = 'LOW';
      else if (pct <= 40) matchedItem.status = 'REORDER';
      else if (pct >= 95) matchedItem.status = 'FULL';
      else matchedItem.status = 'OPTIMAL';

      serverInventory.set(matchedItem.sku.toUpperCase(), matchedItem);
      saveInventoryToDisk();

      const eventId = `mscan-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
      const scanRecord: MobileScanRecord = {
        id: eventId,
        sku: matchedItem.sku,
        barcode: rawCode,
        itemName: matchedItem.name,
        delta,
        previousStock: prevStock,
        newStock,
        unit: matchedItem.unit,
        deviceName: session.deviceName || 'Mobile Barcode Scanner',
        timestamp: Date.now(),
      };

      session.scansCount += 1;
      session.lastScan = scanRecord;
      saveMobileSessionsToDisk();

      broadcastWsEvent({
        type: 'inventory:scanned',
        eventId,
        sessionId: session.sessionId,
        item: matchedItem,
        scan: scanRecord,
        scansCount: session.scansCount,
        timestamp: scanRecord.timestamp,
      });

      res.json({
        success: true,
        notFound: false,
        item: matchedItem,
        scan: scanRecord,
        scansCount: session.scansCount,
        message: `${delta >= 0 ? '+' : ''}${delta} ${matchedItem.unit} updated for ${matchedItem.name}`,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to process barcode scan' });
    }
  });

  // 8. Register unknown barcode live from Paired Mobile Scanner
  app.post('/api/mobile/products/add', (req, res) => {
    try {
      const { sessionId: rawSessionId, deviceToken, name, sku, barcode, category = 'Pantry', currentStock = 10, maxStock = 100, unit = 'units', price = 199, location = 'Zone A-01' } = req.body || {};
      if (!rawSessionId || !deviceToken) {
        res.status(401).json({ error: 'Paired session credentials are required.' });
        return;
      }

      const session = mobileSessions.get(String(rawSessionId).trim().toUpperCase());
      if (
        !session ||
        session.status !== 'paired' ||
        !session.deviceToken ||
        !timingSafeEqualSecret(String(deviceToken), session.deviceToken)
      ) {
        res.status(401).json({ error: 'Scanner session is not authorized.' });
        return;
      }

      if (!name || typeof name !== 'string' || !name.trim()) {
        res.status(400).json({ error: 'Product name is required.' });
        return;
      }

      const cleanBarcode = String(barcode || sku || '').trim();
      const finalSku = (sku ? String(sku) : cleanBarcode || `SKU-${Date.now().toString().slice(-6)}`).trim().toUpperCase();
      const stockNum = Math.max(0, Number(currentStock) || 0);
      const maxNum = Math.max(stockNum || 1, Number(maxStock) || 100);
      const priceNum = Math.max(0, Number(price) || 100);

      let status: 'FULL' | 'OPTIMAL' | 'LOW' | 'REORDER' | 'CRITICAL' = 'OPTIMAL';
      const pct = (stockNum / maxNum) * 100;
      if (stockNum === 0) status = 'CRITICAL';
      else if (pct <= 20) status = 'LOW';
      else if (pct <= 40) status = 'REORDER';
      else if (pct >= 95) status = 'FULL';

      const newProduct: InventoryItemDTO = {
        id: `item-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        name: name.trim(),
        sku: finalSku,
        barcode: cleanBarcode || finalSku,
        category,
        currentStock: stockNum,
        maxStock: maxNum,
        reorderPoint: Math.max(1, Math.round(maxNum * 0.25)),
        unit: unit || 'units',
        price: priceNum,
        location: location || 'Zone A-01',
        expiryDate: '2027-12-31',
        status,
        imageUrl: 'https://images.unsplash.com/photo-1586528116311-ad8dd3c8310d?auto=format&fit=crop&q=80&w=300&h=300',
      };

      serverInventory.set(finalSku, newProduct);
      saveInventoryToDisk();
      session.scansCount += 1;

      const eventId = `mprod-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
      broadcastWsEvent({
        type: 'inventory:product_added',
        eventId,
        sessionId: session.sessionId,
        product: newProduct,
        deviceName: session.deviceName || 'Mobile Barcode Scanner',
        scansCount: session.scansCount,
        timestamp: Date.now(),
      });

      res.json({
        success: true,
        product: newProduct,
        scansCount: session.scansCount,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to register scanned item' });
    }
  });

  // AI Assistant Endpoint (Authenticated)
  app.post('/api/ai/assistant', requireAuth, async (req, res) => {
    try {
      const { message, inventory, history, language } = req.body;

      if (!message || typeof message !== 'string') {
        res.status(400).json({ error: 'Message string is required' });
        return;
      }

      const userLang = typeof language === 'string' && language ? language : 'en';
      const invList: InventoryItemDTO[] = Array.isArray(inventory) ? inventory : [];
      const ai = getAi();

      if (!ai) {
        // Fallback to intelligent rule-based engine
        const fallbackResult = executeRuleBasedAssistant(message, invList, userLang);
        res.json(fallbackResult);
        return;
      }

      // Format inventory context for Gemini
      const inventoryCatalog = invList.map((i) => ({
        sku: i.sku,
        name: i.name,
        category: i.category,
        currentStock: i.currentStock,
        maxStock: i.maxStock,
        unit: i.unit,
        priceInr: i.price,
        status: i.status,
        daysToExpiry: i.daysToExpiry ?? 'N/A',
      }));

      const langMap: Record<string, string> = {
        en: 'English',
        hi: 'Hindi (हिंदी)',
        es: 'Spanish (Español)',
        fr: 'French (Français)',
        de: 'German (Deutsch)',
        ar: 'Arabic (العربية)',
        ja: 'Japanese (日本語)',
        zh: 'Chinese (中文)',
        te: 'Telugu (తెలుగు)',
        ta: 'Tamil (தமிழ்)',
        bn: 'Bengali (বাংলা)',
        mr: 'Marathi (मराठी)',
        gu: 'Gujarati (ગુજરાતી)',
        kn: 'Kannada (ಕನ್ನಡ)',
      };
      const activeLanguageName = langMap[userLang] || userLang;

      const systemPrompt = `You are OmniStock AI Copilot, an elite warehouse inventory intelligence assistant powered by Gemini 3.8 Flash.
All monetary valuations are strictly formatted in Indian Rupees (INR / ₹) with standard Indian numbering (e.g. ₹1,20,500.00).
You have real-time live access to the warehouse catalog provided below.

USER PREFERRED LANGUAGE:
The user interface is currently set to: ${activeLanguageName} (code: "${userLang}").
If the user speaks or queries in ${activeLanguageName} (or if their query is general), respond fluently, naturally, and professionally in ${activeLanguageName}.
If they query in another language (e.g. English, Hinglish, Hindi), reply in that language appropriately.
Ensure SKU codes, exact numbers, and ₹ currency symbols remain intact.

CAPABILITIES:
1. Replenishment & Stock Commands:
   - When a user asks to refill, restock, add, replenish, or top-up items (e.g., "Refill 25 units of Basmati rice", "Add 15 olive oil", "Restock all low items", "कम स्टॉक वाले आइटम भरो"):
     * Match exact SKU(s) from catalog.
     * Formulate appropriate actions in the "actions" array so the frontend immediately updates live inventory in the database.
     * In your reply, provide exact before/after stock numbers, capacity percentages, and line value increments in ₹.
2. Multilingual Fluency:
   - Understand English, Hindi (हिंदी), Hinglish (e.g. "sab low stock refill kar do", "20 packet chawal daalo", "expire hone wala maal batao"), and Indian regional terms.
3. Shelf Life & Expiry Analytics:
   - Identify near-term expiry batches (critical <15 days, warning <30 days, caution <60 days).
   - Suggest FIFO dispatch priority.
4. Valuation & Cost Forecasting:
   - Accurately calculate warehouse holding values, top revenue holdings, category spreads, and restocking budgets.
5. Suggestions:
   - Always return 3-4 context-aware, highly relevant, one-click follow-up suggestion prompts in the "suggestions" array (in the user's active language).

Output MUST be a strictly valid JSON object matching this schema:
{
  "reply": "string (Markdown formatted assistant response with bold text, bullet points, and ₹ currency)",
  "actions": [
    {
      "type": "refill" | "batch_refill" | "reorder_draft" | "filter_view",
      "sku": "string (valid SKU like RC-BAS-5KG, OL-EV-750, etc.)",
      "quantity": number,
      "mode": "add" | "set" | "fill_to_max",
      "items": [ { "sku": "string", "quantity": number, "mode": "add" | "set" | "fill_to_max" } ],
      "reason": "string"
    }
  ],
  "suggestions": ["string", "string", "string"]
}

Current Live Inventory Catalog:
${JSON.stringify(inventoryCatalog, null, 2)}
`;

      const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];

      if (Array.isArray(history) && history.length > 0) {
        for (const h of history.slice(-6)) {
          contents.push({
            role: h.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: h.content }],
          });
        }
      }

      contents.push({
        role: 'user',
        parts: [{ text: message }],
      });

      const response = await ai.models.generateContent({
        model: 'gemini-3.8-flash',
        contents,
        config: {
          systemInstruction: systemPrompt,
          responseMimeType: 'application/json',
          temperature: 0.2,
        },
      });

      const text = response.text || '';
      try {
        const parsed = JSON.parse(text);
        res.json({
          reply: parsed.reply || 'Request processed successfully.',
          actions: Array.isArray(parsed.actions) ? parsed.actions : [],
          suggestions: Array.isArray(parsed.suggestions)
            ? parsed.suggestions
            : ['Refill low stock items', 'Audit expiring batches', 'View valuation'],
        });
      } catch {
        // In case json parsing failed, fallback gracefully
        const fallback = executeRuleBasedAssistant(message, invList, userLang);
        res.json(fallback);
      }
    } catch (err: any) {
      console.error('AI assistant error:', err);
      // Fallback on error so user never gets broken experience
      const fallback = executeRuleBasedAssistant(req.body?.message || '', req.body?.inventory || [], req.body?.language || 'en');
      res.json(fallback);
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });

    // Ensure deep links (/scan, /mobile, /?mobile_pair=1&sid=...) always serve SPA HTML
    const serveDevSpaHtml = async (req: express.Request, res: express.Response, next: express.NextFunction) => {
      try {
        const indexPath = path.resolve(process.cwd(), 'index.html');
        if (fs.existsSync(indexPath)) {
          const template = fs.readFileSync(indexPath, 'utf-8');
          const html = await vite.transformIndexHtml(req.originalUrl, template);
          res.status(200).set({ 'Content-Type': 'text/html' }).end(html);
          return;
        }
      } catch (err: any) {
        vite.ssrFixStacktrace(err);
      }
      next();
    };

    app.get(['/scan', '/scan/*', '/mobile', '/mobile/*'], serveDevSpaHtml);
    app.use(vite.middlewares);

    // Guaranteed SPA HTML fallback in development for deep links
    app.use('*', async (req, res, next) => {
      if (req.method !== 'GET') return next();
      if (req.originalUrl.startsWith('/api') || req.originalUrl.includes('.')) {
        return next();
      }
      await serveDevSpaHtml(req, res, next);
    });
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get(['/', '/scan', '/scan/*', '/mobile', '/mobile/*', '*'], (req, res, next) => {
      if (req.path.startsWith('/api')) {
        return next();
      }
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`OmniStock Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
