-- Demo schema and data used to generate the example plans in ../examples
-- Run through scripts/generate_plans.py --setup (it splits the batches on GO).

IF DB_ID('QpDemo') IS NOT NULL
BEGIN
    ALTER DATABASE QpDemo SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
    DROP DATABASE QpDemo;
END
GO
CREATE DATABASE QpDemo;
GO
ALTER DATABASE QpDemo SET RECOVERY SIMPLE;
GO
USE QpDemo;
GO

CREATE TABLE dbo.Suppliers (
    SupplierId int NOT NULL CONSTRAINT PK_Suppliers PRIMARY KEY CLUSTERED,
    Name nvarchar(100) NOT NULL,
    Country char(2) NOT NULL
);

CREATE TABLE dbo.Categories (
    CategoryId int NOT NULL CONSTRAINT PK_Categories PRIMARY KEY CLUSTERED,
    Name nvarchar(60) NOT NULL,
    ParentCategoryId int NULL
);

CREATE TABLE dbo.Products (
    ProductId int NOT NULL CONSTRAINT PK_Products PRIMARY KEY CLUSTERED,
    Name nvarchar(100) NOT NULL,
    CategoryId int NOT NULL,
    SupplierId int NOT NULL,
    Price decimal(10,2) NOT NULL,
    Discontinued bit NOT NULL
);

CREATE TABLE dbo.Customers (
    CustomerId int NOT NULL CONSTRAINT PK_Customers PRIMARY KEY CLUSTERED,
    Name nvarchar(100) NOT NULL,
    Email varchar(120) NOT NULL,
    AccountCode varchar(20) NOT NULL,
    Country char(2) NOT NULL,
    City nvarchar(60) NOT NULL,
    Segment varchar(20) NOT NULL,
    SignupDate date NOT NULL
);

CREATE TABLE dbo.Orders (
    OrderId int NOT NULL CONSTRAINT PK_Orders PRIMARY KEY CLUSTERED,
    CustomerId int NOT NULL,
    OrderDate datetime2(0) NOT NULL,
    Status varchar(12) NOT NULL,
    ShipCountry char(2) NOT NULL,
    TotalAmount decimal(12,2) NOT NULL
);

CREATE TABLE dbo.OrderLines (
    OrderLineId int NOT NULL CONSTRAINT PK_OrderLines PRIMARY KEY CLUSTERED,
    OrderId int NOT NULL,
    ProductId int NOT NULL,
    Quantity int NOT NULL,
    UnitPrice decimal(10,2) NOT NULL,
    Discount decimal(4,2) NOT NULL
);

-- heap on purpose (RID lookups, table scans)
CREATE TABLE dbo.Payments (
    PaymentId int NOT NULL,
    OrderId int NOT NULL,
    PaidAt datetime2(0) NOT NULL,
    Method varchar(12) NOT NULL,
    Amount decimal(12,2) NOT NULL
);

CREATE TABLE dbo.DailySales (
    SalesDate date NOT NULL,
    ShipCountry char(2) NOT NULL,
    OrderCount int NOT NULL,
    Revenue decimal(14,2) NOT NULL,
    CONSTRAINT PK_DailySales PRIMARY KEY CLUSTERED (SalesDate, ShipCountry)
);
GO

INSERT INTO dbo.Suppliers (SupplierId, Name, Country)
SELECT s.value,
       CONCAT(N'Supplier ', s.value),
       CHOOSE(1 + s.value % 8, 'DE', 'US', 'CN', 'IT', 'PL', 'JP', 'FR', 'HU')
FROM GENERATE_SERIES(1, 200) AS s;

-- 8 root categories, 32 second level, 120 third level
INSERT INTO dbo.Categories (CategoryId, Name, ParentCategoryId)
SELECT s.value,
       CASE WHEN s.value <= 8 THEN CONCAT(N'Department ', s.value)
            WHEN s.value <= 40 THEN CONCAT(N'Group ', s.value)
            ELSE CONCAT(N'Family ', s.value) END,
       CASE WHEN s.value <= 8 THEN NULL
            WHEN s.value <= 40 THEN 1 + (s.value - 9) % 8
            ELSE 9 + (s.value - 41) % 32 END
FROM GENERATE_SERIES(1, 160) AS s;

INSERT INTO dbo.Products (ProductId, Name, CategoryId, SupplierId, Price, Discontinued)
SELECT s.value,
       CONCAT(N'Product ', RIGHT(CONCAT('00000', s.value), 5)),
       41 + ABS(CHECKSUM(HASHBYTES('MD5', CONCAT(s.value, '/1')))) % 120,
       1 + ABS(CHECKSUM(HASHBYTES('MD5', CONCAT(s.value, '/2')))) % 200,
       CAST(1 + (ABS(CHECKSUM(HASHBYTES('MD5', CONCAT(s.value, '/3')))) % 50000) / 100.0 AS decimal(10,2)),
       CASE WHEN ABS(CHECKSUM(HASHBYTES('MD5', CONCAT(s.value, '/4')))) % 20 = 0 THEN 1 ELSE 0 END
FROM GENERATE_SERIES(1, 5000) AS s;
GO

INSERT INTO dbo.Customers (CustomerId, Name, Email, AccountCode, Country, City, Segment, SignupDate)
SELECT s.value,
       CONCAT(N'Customer ', s.value),
       CONCAT('customer', s.value, '@example.com'),
       CAST(100000 + s.value AS varchar(20)),
       x.Country,
       CONCAT(N'City ', x.Country, N' ', 1 + ABS(CHECKSUM(HASHBYTES('MD5', CONCAT(s.value, '/6')))) % 40),
       CHOOSE(1 + ABS(CHECKSUM(HASHBYTES('MD5', CONCAT(s.value, '/7')))) % 10, 'Consumer', 'Consumer', 'Consumer', 'Consumer', 'Consumer', 'Consumer', 'SMB', 'SMB', 'SMB', 'Enterprise'),
       DATEADD(DAY, -(ABS(CHECKSUM(HASHBYTES('MD5', CONCAT(s.value, '/8')))) % 2500), '2025-06-30')
FROM GENERATE_SERIES(1, 50000) AS s
CROSS APPLY (SELECT CHOOSE(1 + ABS(CHECKSUM(HASHBYTES('MD5', CONCAT(s.value, '/5')))) % 20,
        'US', 'US', 'US', 'US', 'US', 'US', 'DE', 'DE', 'DE', 'GB', 'GB', 'FR', 'FR', 'HU', 'PL', 'IT', 'ES', 'NL', 'SE', 'JP') AS Country
        WHERE s.value > 0) AS x;
GO

-- skewed: a few customers place most of the orders
INSERT INTO dbo.Orders WITH (TABLOCK) (OrderId, CustomerId, OrderDate, Status, ShipCountry, TotalAmount)
SELECT s.value,
       1 + CAST(POWER((ABS(CHECKSUM(HASHBYTES('MD5', CONCAT(s.value, '/9')))) % 1000000 / 1000000.0), 3.0) * 49999 AS int),
       DATEADD(SECOND, ABS(CHECKSUM(HASHBYTES('MD5', CONCAT(s.value, '/10')))) % 86400, DATEADD(DAY, -(ABS(CHECKSUM(HASHBYTES('MD5', CONCAT(s.value, '/11')))) % 1095), CAST('2025-06-30' AS datetime2(0)))),
       CHOOSE(1 + ABS(CHECKSUM(HASHBYTES('MD5', CONCAT(s.value, '/12')))) % 20, 'Shipped', 'Shipped', 'Shipped', 'Shipped', 'Shipped', 'Shipped', 'Shipped', 'Shipped',
              'Shipped', 'Shipped', 'Shipped', 'Shipped', 'Shipped', 'Shipped', 'Delivered', 'Delivered', 'Delivered', 'Pending', 'Cancelled', 'Returned'),
       'US',
       0
FROM GENERATE_SERIES(1, 300000) AS s;

UPDATE o SET ShipCountry = c.Country
FROM dbo.Orders AS o
JOIN dbo.Customers AS c ON c.CustomerId = o.CustomerId;
GO

INSERT INTO dbo.OrderLines WITH (TABLOCK) (OrderLineId, OrderId, ProductId, Quantity, UnitPrice, Discount)
SELECT ROW_NUMBER() OVER (ORDER BY o.OrderId, n.value),
       o.OrderId,
       1 + CAST(POWER((ABS(CHECKSUM(HASHBYTES('MD5', CONCAT(CONCAT(o.OrderId, '-', n.value), '/13')))) % 1000000 / 1000000.0), 2.0) * 4999 AS int),
       1 + ABS(CHECKSUM(HASHBYTES('MD5', CONCAT(CONCAT(o.OrderId, '-', n.value), '/14')))) % 8,
       0,
       CASE WHEN ABS(CHECKSUM(HASHBYTES('MD5', CONCAT(CONCAT(o.OrderId, '-', n.value), '/15')))) % 5 = 0 THEN 0.10 ELSE 0 END
FROM dbo.Orders AS o
CROSS APPLY GENERATE_SERIES(1, 1 + o.OrderId % 6) AS n;

UPDATE ol SET UnitPrice = p.Price
FROM dbo.OrderLines AS ol
JOIN dbo.Products AS p ON p.ProductId = ol.ProductId;

UPDATE o SET TotalAmount = t.Total
FROM dbo.Orders AS o
JOIN (SELECT OrderId, SUM(Quantity * UnitPrice * (1 - Discount)) AS Total
      FROM dbo.OrderLines GROUP BY OrderId) AS t ON t.OrderId = o.OrderId;
GO

INSERT INTO dbo.Payments WITH (TABLOCK) (PaymentId, OrderId, PaidAt, Method, Amount)
SELECT ROW_NUMBER() OVER (ORDER BY o.OrderId),
       o.OrderId,
       DATEADD(HOUR, 1 + ABS(CHECKSUM(HASHBYTES('MD5', CONCAT(o.OrderId, '/16')))) % 72, o.OrderDate),
       CHOOSE(1 + ABS(CHECKSUM(HASHBYTES('MD5', CONCAT(o.OrderId, '/17')))) % 4, 'Card', 'Card', 'Transfer', 'Wallet'),
       o.TotalAmount
FROM dbo.Orders AS o
WHERE o.Status <> 'Cancelled';
GO

CREATE INDEX IX_Customers_Country_City ON dbo.Customers (Country, City);
CREATE UNIQUE INDEX UX_Customers_Email ON dbo.Customers (Email);
CREATE INDEX IX_Products_CategoryId ON dbo.Products (CategoryId) INCLUDE (Name, Price);
CREATE INDEX IX_Orders_CustomerId ON dbo.Orders (CustomerId);
CREATE INDEX IX_Orders_OrderDate ON dbo.Orders (OrderDate) INCLUDE (Status, ShipCountry);
CREATE INDEX IX_OrderLines_OrderId ON dbo.OrderLines (OrderId) INCLUDE (ProductId, Quantity, UnitPrice, Discount);
CREATE INDEX IX_Payments_OrderId ON dbo.Payments (OrderId);
GO

-- columnstore copy of the order lines (batch mode examples)
SELECT ol.OrderLineId, ol.OrderId, ol.ProductId, ol.Quantity, ol.UnitPrice, ol.Discount,
       CAST(o.OrderDate AS date) AS OrderDate, o.ShipCountry
INTO dbo.OrderLinesArchive
FROM dbo.OrderLines AS ol
JOIN dbo.Orders AS o ON o.OrderId = ol.OrderId;

CREATE CLUSTERED COLUMNSTORE INDEX CCI_OrderLinesArchive ON dbo.OrderLinesArchive;
GO

CREATE VIEW dbo.vOrderRevenue
AS
SELECT o.OrderId, o.CustomerId, o.OrderDate, o.Status, o.ShipCountry,
       ol.ProductId, ol.Quantity,
       ol.Quantity * ol.UnitPrice * (1 - ol.Discount) AS LineRevenue
FROM dbo.Orders AS o
JOIN dbo.OrderLines AS ol ON ol.OrderId = o.OrderId;
GO

CREATE PROCEDURE dbo.usp_CustomerReport
    @CustomerId int,
    @From date
AS
BEGIN
    SET NOCOUNT ON;

    IF NOT EXISTS (SELECT 1 FROM dbo.Customers WHERE CustomerId = @CustomerId)
    BEGIN
        RAISERROR('Unknown customer', 16, 1);
        RETURN;
    END

    SELECT o.OrderId, o.OrderDate, o.Status, o.TotalAmount
    INTO #orders
    FROM dbo.Orders AS o
    WHERE o.CustomerId = @CustomerId AND o.OrderDate >= @From;

    CREATE CLUSTERED INDEX IX_orders ON #orders (OrderId);

    SELECT cat.Name AS Category, SUM(ol.Quantity) AS Units,
           SUM(ol.Quantity * ol.UnitPrice * (1 - ol.Discount)) AS Revenue
    FROM #orders AS o
    JOIN dbo.OrderLines AS ol ON ol.OrderId = o.OrderId
    JOIN dbo.Products AS p ON p.ProductId = ol.ProductId
    JOIN dbo.Categories AS cat ON cat.CategoryId = p.CategoryId
    GROUP BY cat.Name
    ORDER BY Revenue DESC;

    SELECT o.Status, COUNT(*) AS Orders, SUM(o.TotalAmount) AS Amount,
           SUM(pay.Amount) AS Paid
    FROM #orders AS o
    LEFT JOIN dbo.Payments AS pay ON pay.OrderId = o.OrderId
    GROUP BY o.Status;
END
GO

UPDATE STATISTICS dbo.Customers WITH FULLSCAN;
UPDATE STATISTICS dbo.Orders WITH FULLSCAN;
UPDATE STATISTICS dbo.OrderLines WITH FULLSCAN;
UPDATE STATISTICS dbo.Products WITH FULLSCAN;
UPDATE STATISTICS dbo.Payments WITH FULLSCAN;
GO
