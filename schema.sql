-- Whiteboard elements; the client-defined fields are stored unchanged as JSON
CREATE TABLE IF NOT EXISTS canvas_elements (
    seq INT AUTO_INCREMENT PRIMARY KEY,
    bookingId VARCHAR(64) NOT NULL,
    elementId VARCHAR(128) NOT NULL,
    data JSON NOT NULL,
    UNIQUE KEY one_element_per_booking (bookingId, elementId)
);

-- Chat messages, kept in the order they were sent
CREATE TABLE IF NOT EXISTS chat_messages (
    seq INT AUTO_INCREMENT PRIMARY KEY,
    id VARCHAR(32) NOT NULL UNIQUE,
    bookingId VARCHAR(64) NOT NULL,
    sender VARCHAR(100) NOT NULL,
    text TEXT NOT NULL,
    timestamp DATETIME(3) NOT NULL,
    INDEX by_booking (bookingId)
);

-- One saved game per booking (the whole game state as JSON)
CREATE TABLE IF NOT EXISTS custom_games (
    bookingId VARCHAR(64) PRIMARY KEY,
    state JSON NOT NULL,
    updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);