const fs = require('fs');
const path = require('path');

const DATA_FILE = path.join(__dirname, 'data.json');

function readExpenses() {
  try {
    if (!fs.existsSync(DATA_FILE)) {
      writeExpenses([]);
      return [];
    }
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    writeExpenses([]);
    return [];
  }
}

function writeExpenses(expenses) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(expenses, null, 2), 'utf8');
}

module.exports = { readExpenses, writeExpenses, DATA_FILE };
