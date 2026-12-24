CREATE DATABASE PrintQueue;
GO
USE PrintQueue;
GO
CREATE TABLE Sections (
  Id INT PRIMARY KEY, Name NVARCHAR(60) NOT NULL,
  Detail NVARCHAR(120) NOT NULL, Prefix CHAR(1) NOT NULL
);
CREATE TABLE Tokens (
  Id INT IDENTITY PRIMARY KEY,
  SectionId INT NOT NULL REFERENCES Sections(Id),
  TokenNo INT NOT NULL,
  TokenDate DATE NOT NULL,
  CreatedAt DATETIME2(0) NOT NULL,
  Status VARCHAR(10) NOT NULL DEFAULT 'waiting',
  CONSTRAINT UQ_Token UNIQUE (SectionId, TokenDate, TokenNo)
);
INSERT INTO Sections VALUES
 (1, N'Document printing', N'Print, photocopy, scan', 'A'),
 (2, N'Photo printing', N'Photos, ID and passport size', 'B'),
 (3, N'Banner and flex', N'Banners, stickers, large format', 'C'),
 (4, N'Design and binding', N'Artwork, binding, laminating', 'D');
GO
-- App unique login (password change)
CREATE LOGIN print_queue_app WITH PASSWORD = 'Change-This-Strong#Pass1';
CREATE USER print_queue_app FOR LOGIN print_queue_app;
EXEC sp_addrolemember 'db_datareader', 'print_queue_app';
EXEC sp_addrolemember 'db_datawriter', 'print_queue_app';
