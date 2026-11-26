require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const {
  hashPassword,
  isStaff,
  passwordProblem,
  requireAdmin,
  requireAuth,
  requireRole,
  requireStaff,
  signToken,
  verifyPassword,
  assertSecurityConfig,
} = require('./security');

const app = express();
app.disable('x-powered-by');

// CORS_ORIGINS: comma-separated browser origins allowed to call the API (e.g. the
// dashboard's Vercel URL). When empty, any origin is allowed: every data route
// needs a signed Bearer token, so CORS is not what protects the data.
const allowedOrigins = (process.env.CORS_ORIGINS || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
app.use(cors({
  origin: allowedOrigins.length ? allowedOrigins : true,
  credentials: true,
}));
app.use(express.json({ limit: '10mb' }));

const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/shaba_water_system';

// --- REAL MONGOOSE SCHEMAS & MODELS ---

const managerSchema = new mongoose.Schema({
  fullName: { type: String, required: true },
  username: { type: String, required: true, unique: true },
  email: { type: String, required: true },
  phone: { type: String, required: true },
  password: { type: String, required: true },
  role: { type: String, default: 'manager' },
  createdAt: { type: Date, default: Date.now },
});
const Manager = mongoose.models.Manager || mongoose.model('Manager', managerSchema);

const customerSchema = new mongoose.Schema({
  fullName: { type: String, required: true },
  phone: { type: String, required: true },
  email: { type: String, default: '' },
  address: { type: String, default: '' },
  group: { type: String, default: 'Households' },
  username: { type: String },
  password: { type: String },
  avatar: { type: String, default: '' },
  registrationDate: { type: Date, default: Date.now },
  createdAt: { type: Date, default: Date.now },
});
const Customer = mongoose.models.Customer || mongoose.model('Customer', customerSchema);

const meterSchema = new mongoose.Schema({
  supplyNo: { type: String, required: true },
  customer: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', required: true },
  previousReading: { type: Number, required: true },
  currentReading: { type: Number, required: true },
  units: { type: Number, required: true },
  readingDate: { type: Date, default: Date.now },
  createdAt: { type: Date, default: Date.now },
});
const Meter = mongoose.models.Meter || mongoose.model('Meter', meterSchema);

const billSchema = new mongoose.Schema({
  customer: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', required: true },
  billNumber: { type: String, required: true },
  invoiceNo: { type: String },
  supplyNo: { type: String, default: '' },
  idNo: { type: Number },
  prevReading: { type: Number },
  currReading: { type: Number },
  prevDate: { type: Date },
  currDate: { type: Date },
  previousDate: { type: Date },
  currentDate: { type: Date },
  unitsUsed: { type: Number, default: 0 },
  period: { type: String, default: '' },
  billDate: { type: Date },
  amount: { type: Number, required: true },
  amountDue: { type: Number },
  status: { type: String, default: 'Pending' },
  dueDate: { type: Date },
  createdAt: { type: Date, default: Date.now },
});
const Bill = mongoose.models.Bill || mongoose.model('Bill', billSchema);

const transactionSchema = new mongoose.Schema({
  reference: { type: String, required: true },
  type: { type: String, required: true },
  status: { type: String, default: 'Completed' },
  amount: { type: Number, default: 0 },
  date: { type: String, default: () => new Date().toISOString().split('T')[0] },
  createdAt: { type: Date, default: Date.now },
});
const Transaction = mongoose.models.Transaction || mongoose.model('Transaction', transactionSchema);

// --- HELPERS ---

const formatUsername = (username) => {
  const raw = (username || '').trim();
  if (!raw) return raw;
  return `@${raw.replace(/^@/, '').toLowerCase()}`;
};

// Never send password hashes (or the old plaintext copy) to a client.
const withoutSecrets = (doc) => {
  if (!doc) return doc;
  const plain = doc.toObject ? doc.toObject() : { ...doc };
  delete plain.password;
  delete plain.visiblePassword;
  return plain;
};

// Hashes `password` in an incoming body, or drops it when empty. Returns an error message or ''.
const preparePassword = async (payload) => {
  delete payload.visiblePassword;
  if (payload.password === undefined || payload.password === null || payload.password === '') {
    delete payload.password;
    return '';
  }
  const problem = passwordProblem(String(payload.password));
  if (problem) return problem;
  payload.password = await hashPassword(payload.password);
  return '';
};

// Removes the old plaintext `visiblePassword` copy. Uses the raw collection because the
// field is no longer in the schema (Mongoose would silently drop the $unset).
const clearLegacyPlaintext = (Model, id) =>
  Model.collection.updateOne({ _id: new mongoose.Types.ObjectId(String(id)) }, { $unset: { visiblePassword: '' } });

// Fields a client may never set directly.
const stripProtectedFields = (body) => {
  const payload = { ...body };
  delete payload._id;
  delete payload.__v;
  delete payload.createdAt;
  return payload;
};

const logTransaction = async (reference, type, amount = 0) => {
  try {
    await Transaction.create({
      reference: reference || `TX-${Math.floor(1000 + Math.random() * 9000)}`,
      type,
      amount,
      status: 'Completed',
      date: new Date().toISOString().split('T')[0],
    });
  } catch (err) {
    console.error('Transaction log error:', err.message);
  }
};

const normalizeCustomer = (doc) => {
  const c = withoutSecrets(doc);
  return {
    ...c,
    registrationDate: c.registrationDate || c.createdAt,
    avatar: c.avatar || '',
  };
};

const normalizeMeter = (doc) => {
  const m = doc.toObject ? doc.toObject() : doc;
  const customer = m.customer || null;
  return {
    _id: m._id,
    supplyNo: m.supplyNo,
    customerId: customer,
    customerName: customer?.fullName || '',
    prevReading: m.previousReading,
    currReading: m.currentReading,
    unitsUsed: m.units,
    readingDate: m.readingDate || m.createdAt,
    createdAt: m.createdAt,
  };
};

const normalizeBill = (doc) => {
  const b = doc.toObject ? doc.toObject() : doc;
  const customer = b.customer || null;
  return {
    _id: b._id,
    customerId: customer,
    customerName: customer?.fullName || '',
    customer: customer,
    supplyNo: b.supplyNo || '',
    idNo: b.idNo,
    billNumber: b.billNumber,
    invoiceNo: b.invoiceNo || b.billNumber || '',
    prevReading: b.prevReading,
    currReading: b.currReading,
    prevDate: b.prevDate || b.previousDate,
    currDate: b.currDate || b.currentDate,
    previousDate: b.previousDate || b.prevDate,
    currentDate: b.currentDate || b.currDate,
    unitsUsed: b.unitsUsed ?? 0,
    period: b.period || '',
    billDate: b.billDate,
    amount: b.amount,
    amountDue: b.amountDue ?? b.amount,
    status: b.status,
    dueDate: b.dueDate,
    createdAt: b.createdAt,
  };
};

const buildBillPayload = (body) => {
  const amount = body.amountDue ?? body.amount ?? 0;
  const prev = body.prevReading;
  const curr = body.currReading;
  let unitsUsed = body.unitsUsed ?? body.units;
  if (unitsUsed === undefined && prev != null && curr != null) {
    unitsUsed = Math.max(0, Number(curr) - Number(prev));
  }
  return {
    customer: body.customer || body.customerId,
    billNumber: body.billNumber || body.billId || `BILL-${Date.now()}`,
    supplyNo: body.supplyNo || '',
    idNo: body.idNo,
    prevReading: prev,
    currReading: curr,
    prevDate: body.prevDate || body.previousDate ? new Date(body.prevDate || body.previousDate) : undefined,
    currDate: body.currDate || body.currentDate ? new Date(body.currDate || body.currentDate) : undefined,
    previousDate: body.previousDate || body.prevDate ? new Date(body.previousDate || body.prevDate) : undefined,
    currentDate: body.currentDate || body.currDate ? new Date(body.currentDate || body.currDate) : undefined,
    unitsUsed: unitsUsed ?? 0,
    period: body.period || '',
    billDate: body.billDate ? new Date(body.billDate) : new Date(),
    amount: Number(amount),
    amountDue: Number(amount),
    status: body.status || 'Pending',
    dueDate: body.dueDate ? new Date(body.dueDate) : undefined,
  };
};

const buildMeterPayload = (body) => {
  const prev = Number(body.previousReading ?? body.prevReading ?? 0);
  const curr = Number(body.currentReading ?? body.currReading ?? 0);
  return {
    supplyNo: body.supplyNo,
    customer: body.customer || body.customerId,
    previousReading: prev,
    currentReading: curr,
    units: body.units ?? Math.max(0, curr - prev),
    readingDate: body.readingDate ? new Date(body.readingDate) : new Date(),
  };
};

// --- AUTH ---

const loginAttempts = new Map();
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 10;

// Simple in-memory limit on failed sign-ins per IP (resets when the server restarts).
const tooManyFailures = (ip) => {
  const entry = loginAttempts.get(ip);
  if (!entry) return false;
  if (Date.now() - entry.first > LOGIN_WINDOW_MS) {
    loginAttempts.delete(ip);
    return false;
  }
  return entry.count >= LOGIN_MAX_FAILURES;
};
const recordFailure = (ip) => {
  const entry = loginAttempts.get(ip);
  if (!entry || Date.now() - entry.first > LOGIN_WINDOW_MS) loginAttempts.set(ip, { first: Date.now(), count: 1 });
  else entry.count += 1;
};

app.post('/api/auth/login', async (req, res) => {
  try {
    const { username, password } = req.body || {};
    if (!username || !password) {
      return res.status(400).json({ message: 'Username and password are required' });
    }
    if (tooManyFailures(req.ip)) {
      return res.status(429).json({ message: 'Too many failed sign-in attempts. Try again in 15 minutes.' });
    }

    const cleanUsername = username.toString().trim();
    const usernameCandidates = [...new Set([
      cleanUsername,
      cleanUsername.toLowerCase(),
      formatUsername(cleanUsername),
    ])];

    // Accounts can live in three collections: 'users' (older auth records),
    // managers (staff, including admins) and customers.
    let kind = 'user';
    let collection = mongoose.connection.collection('users');
    let user = await collection.findOne({ username: { $in: usernameCandidates } });
    let role = user ? (user.role || 'customer') : null;

    if (!user) {
      user = await Manager.findOne({ username: { $in: usernameCandidates } }).lean();
      if (user) {
        kind = 'manager';
        collection = Manager.collection;
        role = user.role === 'admin' ? 'admin' : 'manager';
      }
    }
    if (!user) {
      user = await Customer.findOne({ username: { $in: usernameCandidates } }).lean();
      if (user) {
        kind = 'customer';
        collection = Customer.collection;
        role = 'customer';
      }
    }

    const check = user ? await verifyPassword(user.password, password) : { ok: false };
    if (!check.ok) {
      recordFailure(req.ip);
      return res.status(400).json({ message: 'Login Failed: Invalid credentials' });
    }

    // Upgrade a legacy plaintext password to a bcrypt hash and drop the plaintext copy.
    if (check.needsRehash || user.visiblePassword !== undefined) {
      const update = { $unset: { visiblePassword: '' } };
      if (check.needsRehash) update.$set = { password: await hashPassword(password) };
      await collection.updateOne({ _id: user._id }, update);
    }
    loginAttempts.delete(req.ip);

    const token = signToken({ id: user._id, role, kind });
    res.json({
      token,
      user: {
        _id: user._id,
        role,
        username: user.username,
        name: user.fullName,
        email: user.email,
        phone: user.phone,
      },
    });
  } catch (err) {
    console.error('Login Error:', err.message);
    res.status(500).json({ message: 'Sign-in failed. Try again.' });
  }
});

// --- AUTH/ME (return the signed-in account) ---

app.get('/api/auth/me', requireAuth, async (req, res) => {
  try {
    const { id, kind } = req.auth;
    if (!mongoose.Types.ObjectId.isValid(id)) return res.status(401).json({ message: 'Session is invalid or expired' });

    if (kind === 'manager') {
      const manager = await Manager.findById(id);
      if (!manager) return res.status(404).json({ message: 'User not found' });
      return res.json({
        _id: manager._id,
        role: req.auth.role,
        username: manager.username,
        fullName: manager.fullName,
        email: manager.email,
        phone: manager.phone,
      });
    }

    if (kind === 'customer') {
      const customer = await Customer.findById(id);
      if (!customer) return res.status(404).json({ message: 'User not found' });
      const meter = await Meter.findOne({ customer: customer._id });
      return res.json({
        _id: customer._id,
        role: 'customer',
        fullName: customer.fullName,
        username: customer.username,
        email: customer.email,
        phone: customer.phone,
        address: customer.address || '',
        group: customer.group || 'Guuri',
        avatar: customer.avatar || '',
        supplyNo: meter ? meter.supplyNo : '',
        supplyNumber: meter ? meter.supplyNo : '',
      });
    }

    const authUser = await mongoose.connection
      .collection('users')
      .findOne({ _id: new mongoose.Types.ObjectId(id) });
    if (!authUser) return res.status(404).json({ message: 'User not found' });
    return res.json({
      _id: authUser._id,
      role: authUser.role,
      fullName: authUser.fullName || '',
      username: authUser.username,
      email: authUser.email || '',
      phone: authUser.phone || '',
      address: authUser.address || '',
      group: authUser.group || '',
      avatar: authUser.avatar || '',
      supplyNo: authUser.supplyNo || authUser.meterNumber || '',
      supplyNumber: authUser.supplyNo || authUser.meterNumber || '',
    });
  } catch (err) {
    console.error('Auth/me error:', err.message);
    res.status(500).json({ message: 'Could not load the account' });
  }
});

// --- DASHBOARD ---

app.get('/api/dashboard/stats', requireStaff, async (req, res) => {
  try {
    const customers = await Customer.countDocuments();
    const billsPaid = await Bill.countDocuments({ status: { $in: ['Paid', 'PAID'] } });
    const overdue = await Bill.countDocuments({ status: { $in: ['Overdue', 'OVERDUE'] } });
    const paidBills = await Bill.find({ status: { $in: ['Paid', 'PAID'] } });
    const revenue = paidBills.reduce((sum, b) => sum + (b.amountDue ?? b.amount ?? 0), 0);
    res.status(200).json({ customers, billsPaid, overdue, revenue });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// --- MANAGERS (admin only) ---

app.get('/api/managers', requireAdmin, async (req, res) => {
  try {
    const managers = await Manager.find().select('-password').sort({ createdAt: -1 });
    res.status(200).json(managers);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/managers', requireAdmin, async (req, res) => {
  try {
    const data = { ...stripProtectedFields(req.body), username: formatUsername(req.body.username) };
    if (data.phoneNumber && !data.phone) data.phone = data.phoneNumber;
    if (!data.password) return res.status(400).json({ success: false, message: 'Password is required' });
    const problem = await preparePassword(data);
    if (problem) return res.status(400).json({ success: false, message: problem });
    const newManager = new Manager(data);
    await newManager.save();
    await logTransaction(`TX-${Math.floor(1000 + Math.random() * 9000)}`, `Manager Registered: ${newManager.fullName}`, 0);
    res.status(201).json({ success: true, manager: withoutSecrets(newManager) });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.put('/api/managers/:id', requireAdmin, async (req, res) => {
  try {
    const data = stripProtectedFields(req.body);
    if (data.username) data.username = formatUsername(data.username);
    if (data.phoneNumber) data.phone = data.phoneNumber;
    const problem = await preparePassword(data);
    if (problem) return res.status(400).json({ success: false, message: problem });
    const manager = await Manager.findByIdAndUpdate(req.params.id, data, { new: true });
    if (!manager) return res.status(404).json({ success: false, message: 'Manager not found' });
    res.status(200).json({ success: true, manager: withoutSecrets(manager) });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.delete('/api/managers/:id', requireAdmin, async (req, res) => {
  try {
    if (String(req.params.id) === String(req.auth.id)) {
      return res.status(400).json({ success: false, message: 'You cannot delete your own account' });
    }
    const manager = await Manager.findByIdAndDelete(req.params.id);
    if (!manager) return res.status(404).json({ success: false, message: 'Manager not found' });
    res.status(200).json({ success: true, message: 'Manager deleted' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// --- CUSTOMERS ---

app.get('/api/customers', requireStaff, async (req, res) => {
  try {
    const customers = await Customer.find().sort({ createdAt: -1 });
    res.status(200).json(customers.map(normalizeCustomer));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/customers', requireStaff, async (req, res) => {
  try {
    const payload = stripProtectedFields(req.body);
    const problem = await preparePassword(payload);
    if (problem) return res.status(400).json({ success: false, message: problem });
    const newCustomer = new Customer(payload);
    await newCustomer.save();
    await logTransaction(`TX-${Math.floor(1000 + Math.random() * 9000)}`, `Customer Registered: ${newCustomer.fullName}`, 0);
    res.status(201).json({ success: true, customer: normalizeCustomer(newCustomer) });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.put('/api/customers/:id', requireStaff, async (req, res) => {
  try {
    const payload = stripProtectedFields(req.body);
    const problem = await preparePassword(payload);
    if (problem) return res.status(400).json({ success: false, message: problem });
    const customer = await Customer.findByIdAndUpdate(req.params.id, payload, { new: true });
    if (!customer) return res.status(404).json({ success: false, message: 'Customer not found' });
    await clearLegacyPlaintext(Customer, customer._id);
    res.status(200).json({ success: true, customer: normalizeCustomer(customer) });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.delete('/api/customers/:id', requireStaff, async (req, res) => {
  try {
    const customer = await Customer.findByIdAndDelete(req.params.id);
    if (!customer) return res.status(404).json({ success: false, message: 'Customer not found' });
    res.status(200).json({ success: true, message: 'Customer deleted' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Changes a customer's password. Customers can only change their own.
app.post('/api/customers/update-password', requireAuth, async (req, res) => {
  try {
    const { oldPassword, newPassword } = req.body || {};
    const customerId = req.auth.role === 'customer' ? req.auth.id : req.body.customerId;
    if (!isStaff(req) && req.auth.role !== 'customer') return res.status(403).json({ message: 'Not allowed' });
    if (!mongoose.Types.ObjectId.isValid(customerId)) return res.status(400).json({ message: 'Invalid customer' });

    const account = await Customer.findById(customerId);
    if (!account) {
      return res.status(404).json({ message: "Customer not found" });
    }
    const check = await verifyPassword(account.password, oldPassword);
    if (!check.ok) {
      return res.status(400).json({ message: "Current password input is incorrect" });
    }
    const problem = passwordProblem(String(newPassword || ''));
    if (problem) return res.status(400).json({ message: problem });
    await Customer.updateOne({ _id: account._id }, { $set: { password: await hashPassword(newPassword) } });
    await clearLegacyPlaintext(Customer, account._id);
    res.sendStatus(200);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Customers update their own profile (identified only by their session token).
app.put('/api/customer/profile/update', requireAuth, requireRole('customer'), async (req, res) => {
  try {
    const { name, fullName, email, username, oldPassword, newPassword, avatar, address, phone } = req.body || {};
    const customer = await Customer.findById(req.auth.id);

    if (!customer) {
      return res.status(404).json({ success: false, message: "Macaamiilka la raadinayo lama helin" });
    }

    let newPasswordHash = null;
    if (newPassword) {
      if (!oldPassword) {
        return res.status(400).json({ success: false, message: "Waa qasab inaad geliso password-kaagii hore si aad u beddesho!" });
      }
      const check = await verifyPassword(customer.password, oldPassword);
      if (!check.ok) {
        return res.status(400).json({ success: false, message: "Password-kii hore waa khaldan yahay" });
      }
      const problem = passwordProblem(String(newPassword));
      if (problem) return res.status(400).json({ success: false, message: problem });
      newPasswordHash = await hashPassword(newPassword);
    }

    const resolvedName = fullName || name;
    if (resolvedName) customer.fullName = resolvedName;
    if (email) customer.email = email;
    if (username) customer.username = formatUsername(username);
    if (avatar) customer.avatar = avatar;
    if (address !== undefined) customer.address = address;
    if (phone !== undefined) customer.phone = phone;
    if (newPasswordHash) customer.password = newPasswordHash;

    await customer.save();
    await clearLegacyPlaintext(Customer, customer._id);

    const meter = await Meter.findOne({ customer: customer._id });
    const supplyNumber = meter ? meter.supplyNo : '';

    res.json({
      success: true,
      user: {
        _id: customer._id,
        role: 'customer',
        username: customer.username,
        name: customer.fullName,
        fullName: customer.fullName,
        email: customer.email,
        phone: customer.phone,
        address: customer.address || '',
        avatar: customer.avatar || '',
        supplyNumber: supplyNumber,
        supplyNo: supplyNumber
      }
    });
  } catch (err) {
    console.error("Profile update error:", err.message);
    res.status(500).json({ success: false, message: err.message || "Cilad ayaa dhacday" });
  }
});

// --- METERS ---

app.get('/api/meters', requireStaff, async (req, res) => {
  try {
    const meters = await Meter.find().populate('customer').sort({ createdAt: -1 });
    res.status(200).json(meters.map(normalizeMeter));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Staff can look up any meter; customers only their own.
app.get('/api/meters/latest', requireAuth, async (req, res) => {
  try {
    const { supplyNo, customerId } = req.query;
    const query = {};
    if (isStaff(req)) {
      if (supplyNo) query.supplyNo = String(supplyNo);
      if (customerId) query.customer = String(customerId);
    } else {
      query.customer = req.auth.id;
      if (supplyNo) query.supplyNo = String(supplyNo);
    }
    const meter = await Meter.findOne(query).populate('customer').sort({ createdAt: -1 });
    if (!meter) return res.status(200).json(null);
    res.status(200).json(normalizeMeter(meter));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/meters', requireStaff, async (req, res) => {
  try {
    const newMeter = new Meter(buildMeterPayload(req.body));
    await newMeter.save();
    const populated = await Meter.findById(newMeter._id).populate('customer');
    await logTransaction(`TX-${Math.floor(1000 + Math.random() * 9000)}`, `Meter Reading: ${newMeter.supplyNo}`, 0);
    res.status(201).json({ success: true, meter: normalizeMeter(populated) });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.put('/api/meters/:id', requireStaff, async (req, res) => {
  try {
    const meter = await Meter.findByIdAndUpdate(req.params.id, buildMeterPayload(req.body), { new: true }).populate('customer');
    if (!meter) return res.status(404).json({ success: false, message: 'Meter not found' });
    res.status(200).json({ success: true, meter: normalizeMeter(meter) });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.delete('/api/meters/:id', requireStaff, async (req, res) => {
  try {
    const meter = await Meter.findByIdAndDelete(req.params.id);
    if (!meter) return res.status(404).json({ success: false, message: 'Meter not found' });
    res.status(200).json({ success: true, message: 'Meter deleted' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// --- BILLING ---

// Staff see all bills (optionally filtered); customers only their own.
const listBills = async (req, res) => {
  try {
    const filter = {};
    if (isStaff(req)) {
      if (req.query.customerId) filter.customer = String(req.query.customerId);
    } else {
      filter.customer = req.auth.id;
    }
    if (req.query.status) {
      const requestedStatus = String(req.query.status).toLowerCase();
      if (requestedStatus === 'unpaid' || requestedStatus === 'unsettled') {
        filter.status = { $in: ['Pending', 'Overdue', 'UNPAID', 'OVERDUE'] };
      } else if (requestedStatus === 'paid') {
        filter.status = { $in: ['Paid', 'PAID'] };
      } else {
        filter.status = String(req.query.status);
      }
    }
    const bills = await Bill.find(filter).populate('customer').sort({ createdAt: -1 });
    res.status(200).json(bills.map((bill) => {
      const normalized = normalizeBill(bill);
      // populate() returns the whole customer document: strip its password fields.
      normalized.customer = withoutSecrets(normalized.customer);
      normalized.customerId = normalized.customer;
      return normalized;
    }));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

const createBill = async (req, res) => {
  try {
    const payload = buildBillPayload(req.body);

    const lastBillItem = await Bill.findOne().sort({ invoiceNo: -1 });
    let assignedSequence = 1;
    if (lastBillItem && lastBillItem.invoiceNo) {
      const lastNum = parseInt(lastBillItem.invoiceNo.replace('BILL-', ''), 10);
      if (!isNaN(lastNum)) {
        assignedSequence = lastNum + 1;
      }
    }
    payload.invoiceNo = assignedSequence.toString();
    payload.idNo = assignedSequence;
    payload.billNumber = `BILL-${assignedSequence}`;

    const newBill = new Bill(payload);
    await newBill.save();
    const populated = await Bill.findById(newBill._id).populate('customer');
    await logTransaction(newBill.billNumber, 'Billing Bill Generated', newBill.amount);
    const normalized = normalizeBill(populated);
    normalized.customer = withoutSecrets(normalized.customer);
    normalized.customerId = normalized.customer;
    res.status(201).json({ success: true, bill: normalized });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

app.get('/api/bills/next-id', requireStaff, async (req, res) => {
  try {
    const lastBillItem = await Bill.findOne().sort({ invoiceNo: -1 });
    let assignedSequence = 1;
    if (lastBillItem && lastBillItem.invoiceNo) {
      const lastNum = parseInt(lastBillItem.invoiceNo.replace('BILL-', ''), 10);
      if (!isNaN(lastNum)) {
        assignedSequence = lastNum + 1;
      }
    }
    res.status(200).json({ nextId: assignedSequence.toString() });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Updates the signed-in admin's own name and email.
app.put('/api/admin/profile', requireAdmin, async (req, res) => {
  try {
    const { name, email } = req.body || {};
    const admin = await Manager.findById(req.auth.id);
    if (admin) {
      if (name) admin.fullName = name;
      if (email) admin.email = email;
      await admin.save();
    }
    res.status(200).json({ name, email, role: 'admin', username: admin ? admin.username : '' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.get('/api/billing', requireAuth, listBills);
app.get('/api/bills', requireAuth, listBills);
app.post('/api/billing', requireStaff, createBill);
app.post('/api/bills', requireStaff, createBill);

const updateBill = async (req, res) => {
  try {
    const bill = await Bill.findByIdAndUpdate(req.params.id, buildBillPayload(req.body), { new: true }).populate('customer');
    if (!bill) return res.status(404).json({ success: false, message: 'Bill not found' });
    const normalized = normalizeBill(bill);
    normalized.customer = withoutSecrets(normalized.customer);
    normalized.customerId = normalized.customer;
    res.status(200).json({ success: true, bill: normalized });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

app.put('/api/billing/:id', requireStaff, updateBill);
app.put('/api/bills/:id', requireStaff, updateBill);

const deleteBill = async (req, res) => {
  try {
    const bill = await Bill.findByIdAndDelete(req.params.id);
    if (!bill) return res.status(404).json({ success: false, message: 'Bill not found' });
    res.status(200).json({ success: true, message: 'Bill deleted' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

app.delete('/api/billing/:id', requireStaff, deleteBill);
app.delete('/api/bills/:id', requireStaff, deleteBill);

app.get('/api/transactions', requireStaff, async (req, res) => {
  try {
    const transactions = await Transaction.find().sort({ createdAt: -1 }).limit(10);
    res.status(200).json(transactions);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Records a payment and marks the bill paid. NOTE: there is no payment-gateway
// verification yet, so customers may only record payments against their own bills.
app.post('/api/payments/pay', requireAuth, async (req, res) => {
  try {
    const { supplyNo, amount, gateway } = req.body || {};
    const customerId = isStaff(req) ? req.body.customerId : req.auth.id;
    if (!customerId && !supplyNo) return res.status(400).json({ message: 'customerId or supplyNo is required' });

    const match = [];
    if (customerId) match.push({ customer: String(customerId) });
    if (supplyNo && isStaff(req)) match.push({ supplyNo: String(supplyNo) });
    const query = { $or: match, status: { $in: ['Pending', 'Overdue'] } };
    // A customer's supplyNo only narrows their own bills; it never reaches someone else's.
    if (!isStaff(req) && supplyNo) query.supplyNo = String(supplyNo);
    const bill = await Bill.findOne(query).sort({ createdAt: -1 });

    if (bill) {
      bill.status = 'Paid';
      await bill.save();
    }

    const transactionId = `TXN-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;

    const Payment = mongoose.models.Payment || mongoose.model('Payment', new mongoose.Schema({
      bill: { type: mongoose.Schema.Types.ObjectId, ref: 'Bill' },
      customer: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer' },
      amount: Number,
      paymentMethod: String,
      transactionId: String,
      status: String,
      paidAt: Date
    }));

    const payment = await Payment.create({
      bill: bill ? bill._id : null,
      customer: bill ? bill.customer : customerId,
      amount: Number(amount || 0),
      paymentMethod: gateway || 'MOBILE_APP',
      transactionId: transactionId,
      status: 'SUCCESS',
      paidAt: new Date()
    });

    await logTransaction(transactionId, `Bill Payment via ${gateway || 'MOBILE_APP'}`, Number(amount || 0));

    res.status(200).json({ success: true, payment });
  } catch (error) {
    console.error('Payment pay error:', error.message);
    res.status(500).json({ message: error.message });
  }
});

// No admin account is created automatically. Create one with
// ADMIN_USERNAME / ADMIN_PASSWORD and `npm run create-admin` (see README).

const PORT = process.env.PORT || 5000;

if (require.main === module) {
  assertSecurityConfig();
  mongoose.connect(MONGO_URI)
    .then(() => console.log('🚀 DB connected perfectly for Shaba Real-time Records!'))
    .catch((err) => console.error('❌ MongoDB initialization error:', err.message));
  app.listen(PORT, () => {
    console.log(`⚡ Shaba Core database engine active on port ${PORT}`);
  });
}

module.exports = { app, Manager, Customer, Meter, Bill };
