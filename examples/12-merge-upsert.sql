-- title: MERGE upsert
-- description: MERGE into a summary table from an aggregated source. A wide modification plan with many operators.
BEGIN TRANSACTION;

MERGE dbo.DailySales AS target
USING (
    SELECT CAST(o.OrderDate AS date) AS SalesDate, o.ShipCountry,
           COUNT(*) AS OrderCount, SUM(o.TotalAmount) AS Revenue
    FROM dbo.Orders AS o
    WHERE o.OrderDate >= '2025-04-01' AND o.Status <> 'Cancelled'
    GROUP BY CAST(o.OrderDate AS date), o.ShipCountry
) AS source
ON target.SalesDate = source.SalesDate AND target.ShipCountry = source.ShipCountry
WHEN MATCHED AND (target.OrderCount <> source.OrderCount OR target.Revenue <> source.Revenue) THEN
    UPDATE SET OrderCount = source.OrderCount, Revenue = source.Revenue
WHEN NOT MATCHED BY TARGET THEN
    INSERT (SalesDate, ShipCountry, OrderCount, Revenue)
    VALUES (source.SalesDate, source.ShipCountry, source.OrderCount, source.Revenue)
WHEN NOT MATCHED BY SOURCE AND target.SalesDate >= '2025-04-01' THEN
    DELETE;

ROLLBACK TRANSACTION;
