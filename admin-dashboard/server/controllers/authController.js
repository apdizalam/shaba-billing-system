import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import Manager from '../models/Manager.js';

// Login controller: supports admin and manager roles
// Supports both bcrypt-hashed passwords (seeded users) and plain-text passwords (newly registered managers)
export const login = async (req, res) => {
  try {
    const { username, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({ message: 'Username and password are required.' });
    }

    // Case-insensitive username lookup
    // Escape the username so it is matched literally (no regex injection).
    const safeUsername = String(username).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const user = await Manager.findOne({ username: new RegExp(`^${safeUsername}$`, 'i') });

    if (!user) return res.status(401).json({ message: 'Invalid credentials.' });

    // Try bcrypt comparison first (for seeded/hashed passwords)
    let isMatch = false;
    try {
      isMatch = await bcrypt.compare(password, user.password);
    } catch (bcryptErr) {
      // bcrypt.compare throws if the stored value is not a valid bcrypt hash
      // This is expected for plain-text stored passwords — fall through to direct comparison
      isMatch = false;
    }


    if (!isMatch) return res.status(401).json({ message: 'Invalid credentials.' });

    const secret = process.env.JWT_SECRET;
    if (!secret || secret.length < 32) {
      console.error('JWT_SECRET must be set to at least 32 characters.');
      return res.status(503).json({ message: 'Authentication is not configured.' });
    }
    const token = jwt.sign({ id: user._id, role: user.role }, secret, { expiresIn: '12h' });

    res.json({
      token,
      user: {
        id: user._id,
        fullName: user.fullName,
        email: user.email,
        username: user.username,
        role: user.role
      }
    });
  } catch (err) {
    console.error('Auth login error:', err);
    res.status(500).json({ message: 'Server error during login.' });
  }
};

export default { login };
