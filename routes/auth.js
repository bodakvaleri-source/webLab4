const express = require('express');
const bcrypt = require('bcryptjs');
const pool = require('../db');

const router = express.Router();

// GET /auth/register
router.get('/register', (req, res) => {
  if (req.session.userId) {
    return res.redirect('/');
  }
  res.render('register', { error: null });
});

// GET /auth/login
router.get('/login', (req, res) => {
  if (req.session.userId) {
    return res.redirect('/');
  }
  res.render('login', { error: null });
});

// POST /auth/register
router.post('/register', async (req, res) => {
  const { username, email, password, confirmPassword } = req.body;

  if (!username || !email || !password || !confirmPassword) {
    return res.render('register', { error: 'Усі поля повинні бути заповнені.' });
  }

  if (password !== confirmPassword) {
    return res.render('register', { error: 'Паролі не співпадають.' });
  }

  try {
    const existingUser = await pool.query(
      'SELECT * FROM users WHERE email = $1 OR username = $2',
      [email, username]
    );

    if (existingUser.rows.length > 0) {
      return res.render('register', { error: 'Користувач з таким email або username вже існує.' });
    }

    const hashedPassword = await bcrypt.hash(password, 12);

    const newUser = await pool.query(
      'INSERT INTO users (username, email, password) VALUES ($1, $2, $3) RETURNING id, username',
      [username, email, hashedPassword]
    );

    req.session.userId = newUser.rows[0].id;
    req.session.username = newUser.rows[0].username;

    res.redirect('/');
  } catch (error) {
    console.error(error);
    res.render('register', { error: 'Помилка при реєстрації.' });
  }
});

// POST /auth/login
router.post('/login', async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.render('login', { error: 'Введіть email і пароль.' });
  }

  try {
    const userResult = await pool.query(
      'SELECT * FROM users WHERE email = $1',
      [email]
    );

    if (userResult.rows.length === 0) {
      return res.render('login', { error: 'Користувача не знайдено.' });
    }

    const user = userResult.rows[0];

    const isMatch = await bcrypt.compare(password, user.password);

    if (!isMatch) {
      return res.render('login', { error: 'Неправильний пароль.' });
    }

    req.session.userId = user.id;
    req.session.username = user.username;

    res.redirect('/');
  } catch (error) {
    console.error(error);
    res.render('login', { error: 'Помилка при вході.' });
  }
});

// POST /auth/logout
router.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.redirect('/auth/login');
  });
});

module.exports = router;