CREATE TABLE chunks(id TEXT PRIMARY KEY, board TEXT, pdf TEXT, page INTEGER,total INTEGER,title TEXT,url TEXT,body TEXT);
CREATE VIRTUAL TABLE search USING fts5(id UNINDEXED,board UNINDEXED,title,body, tokenize='porter unicode61');
CREATE TRIGGER chunk_insert AFTER INSERT ON chunks BEGIN
 INSERT INTO search VALUES(new.id,new.board,new.title,new.body);
END;
CREATE TRIGGER chunk_update AFTER UPDATE ON chunks BEGIN
 DELETE FROM search WHERE id=old.id;
 INSERT INTO search VALUES(new.id,new.board,new.title,new.body);
END;
CREATE TABLE edges(board TEXT,entity TEXT,chunk TEXT,PRIMARY KEY(board,entity,chunk));
CREATE TABLE embeddings(hash TEXT PRIMARY KEY,vector TEXT);
CREATE TABLE usage(model TEXT,tokens INTEGER,cost REAL,created TEXT DEFAULT CURRENT_TIMESTAMP);
