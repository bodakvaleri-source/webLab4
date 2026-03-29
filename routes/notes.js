const express = require('express');
const router = express.Router();
const pool = require('../db');
const { requireAuth } = require('../middleware/auth');

function normalizeQuery(query) {
  const allowedLimits = [5, 10, 20, 50];
  const allowedSorts = ['newest', 'oldest'];
  const allowedPeriods = ['all', '7d', '30d'];

  let page = parseInt(query.page, 10);
  if (!Number.isInteger(page) || page < 1) {
    page = 1;
  }

  let limit = parseInt(query.limit, 10);
  if (!allowedLimits.includes(limit)) {
    limit = 10;
  }

  let sort = String(query.sort || '').trim().toLowerCase();
  if (!allowedSorts.includes(sort)) {
    sort = 'newest';
  }

  let period = String(query.period || '').trim().toLowerCase();
  if (!allowedPeriods.includes(period)) {
    period = 'all';
  }

  let search = String(query.search || '').trim();
  if (search.length > 100) {
    search = search.slice(0, 100);
  }

  return { page, limit, sort, period, search };
}

function buildFilters({ userId, search, period }) {
  const conditions = ['user_id = $1'];
  const values = [userId];
  let index = 2;

  if (search) {
    conditions.push(`(title ILIKE $${index} OR content ILIKE $${index})`);
    values.push(`%${search}%`);
    index++;
  }

  if (period === '7d') {
    conditions.push(`created_at >= NOW() - INTERVAL '7 days'`);
  } else if (period === '30d') {
    conditions.push(`created_at >= NOW() - INTERVAL '30 days'`);
  }

  return {
    whereSql: `WHERE ${conditions.join(' AND ')}`,
    values,
  };
}

function escapeCsv(value) {
  if (value === null || value === undefined) {
    return '""';
  }

  const str = String(value).replace(/"/g, '""');
  return `"${str}"`;
}

// GET /notes — список нотаток з query-параметрами
router.get('/', requireAuth, async (req, res) => {
  const query = normalizeQuery(req.query);
  const filters = buildFilters({
    userId: req.session.userId,
    search: query.search,
    period: query.period,
  });

  const orderDirection = query.sort === 'oldest' ? 'ASC' : 'DESC';

  try {
    const countResult = await pool.query(
      `SELECT COUNT(*)::int AS total
       FROM notes
       ${filters.whereSql}`,
      filters.values
    );

    const totalItems = countResult.rows[0].total;
    const totalPages = Math.max(1, Math.ceil(totalItems / query.limit));
    const currentPage = Math.min(query.page, totalPages);
    const offset = (currentPage - 1) * query.limit;

    const notesResult = await pool.query(
      `SELECT *
       FROM notes
       ${filters.whereSql}
       ORDER BY created_at ${orderDirection}, id ${orderDirection}
       LIMIT $${filters.values.length + 1}
       OFFSET $${filters.values.length + 2}`,
      [...filters.values, query.limit, offset]
    );

    res.render('notes/index', {
      title: 'Мої нотатки',
      notes: notesResult.rows,
      filters: {
        search: query.search,
        period: query.period,
        sort: query.sort,
        limit: query.limit,
        page: currentPage,
      },
      pagination: {
        totalItems,
        totalPages,
        hasPrev: currentPage > 1,
        hasNext: currentPage < totalPages,
        prevPage: currentPage - 1,
        nextPage: currentPage + 1,
      },
    });
  } catch (error) {
    console.error(error);
    res.status(500).send('Помилка при завантаженні нотаток');
  }
});

// GET /notes/export.csv — експорт відфільтрованого/відсортованого списку
router.get('/export.csv', requireAuth, async (req, res) => {
  const query = normalizeQuery(req.query);
  const filters = buildFilters({
    userId: req.session.userId,
    search: query.search,
    period: query.period,
  });

  const orderDirection = query.sort === 'oldest' ? 'ASC' : 'DESC';

  try {
    const result = await pool.query(
      `SELECT id, title, content, created_at, updated_at
       FROM notes
       ${filters.whereSql}
       ORDER BY created_at ${orderDirection}, id ${orderDirection}`,
      filters.values
    );

    const rows = result.rows;

    const header = ['id', 'title', 'content', 'created_at', 'updated_at'];
    const csvLines = [header.join(',')];

    for (const row of rows) {
      csvLines.push([
        escapeCsv(row.id),
        escapeCsv(row.title),
        escapeCsv(row.content),
        escapeCsv(row.created_at),
        escapeCsv(row.updated_at),
      ].join(','));
    }

    const csv = '\uFEFF' + csvLines.join('\n');

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="notes-export.csv"');
    res.send(csv);
  } catch (error) {
    console.error(error);
    res.status(500).send('Помилка при експорті CSV');
  }
});

// GET /notes/new — форма створення
router.get('/new', requireAuth, (req, res) => {
  res.render('notes/new', {
    title: 'Нова нотатка',
    error: null
  });
});

// POST /notes — створити нотатку
router.post('/', requireAuth, async (req, res) => {
  const { title, content } = req.body;

  if (!title || !content) {
    return res.render('notes/new', {
      title: 'Нова нотатка',
      error: 'Заповніть усі поля'
    });
  }

  try {
    await pool.query(
      'INSERT INTO notes (user_id, title, content) VALUES ($1, $2, $3)',
      [req.session.userId, title, content]
    );

    res.redirect('/notes');
  } catch (error) {
    console.error(error);
    res.status(500).send('Помилка при створенні нотатки');
  }
});

// GET /notes/:id/edit — форма редагування
router.get('/:id/edit', requireAuth, async (req, res) => {
  const noteId = req.params.id;

  try {
    const result = await pool.query(
      'SELECT * FROM notes WHERE id = $1 AND user_id = $2',
      [noteId, req.session.userId]
    );

    if (result.rows.length === 0) {
      return res.status(404).send('Нотатку не знайдено');
    }

    res.render('notes/edit', {
      title: 'Редагувати нотатку',
      note: result.rows[0],
      error: null
    });
  } catch (error) {
    console.error(error);
    res.status(500).send('Помилка при відкритті нотатки');
  }
});

// POST /notes/:id — зберегти зміни
router.post('/:id', requireAuth, async (req, res) => {
  const noteId = req.params.id;
  const { title, content } = req.body;

  if (!title || !content) {
    return res.render('notes/edit', {
      title: 'Редагувати нотатку',
      note: { id: noteId, title, content },
      error: 'Заповніть усі поля'
    });
  }

  try {
    const result = await pool.query(
      `UPDATE notes
       SET title = $1, content = $2, updated_at = NOW()
       WHERE id = $3 AND user_id = $4
       RETURNING *`,
      [title, content, noteId, req.session.userId]
    );

    if (result.rows.length === 0) {
      return res.status(404).send('Нотатку не знайдено');
    }

    res.redirect('/notes');
  } catch (error) {
    console.error(error);
    res.status(500).send('Помилка при оновленні нотатки');
  }
});

// POST /notes/:id/delete — видалити нотатку
router.post('/:id/delete', requireAuth, async (req, res) => {
  const noteId = req.params.id;

  try {
    const result = await pool.query(
      'DELETE FROM notes WHERE id = $1 AND user_id = $2 RETURNING *',
      [noteId, req.session.userId]
    );

    if (result.rows.length === 0) {
      return res.status(404).send('Нотатку не знайдено');
    }

    res.redirect('/notes');
  } catch (error) {
    console.error(error);
    res.status(500).send('Помилка при видаленні нотатки');
  }
});

module.exports = router;