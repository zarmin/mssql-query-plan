-- title: Window functions
-- description: ROW_NUMBER, LAG and a running total per customer - Segment, Sequence Project and Window Spool operators.
WITH monthly AS (
    SELECT o.CustomerId,
           DATEFROMPARTS(YEAR(o.OrderDate), MONTH(o.OrderDate), 1) AS Month,
           SUM(o.TotalAmount) AS Amount
    FROM dbo.Orders AS o
    WHERE o.CustomerId <= 500
    GROUP BY o.CustomerId, DATEFROMPARTS(YEAR(o.OrderDate), MONTH(o.OrderDate), 1)
)
SELECT m.CustomerId, m.Month, m.Amount,
       ROW_NUMBER() OVER (PARTITION BY m.CustomerId ORDER BY m.Amount DESC) AS RankInCustomer,
       LAG(m.Amount) OVER (PARTITION BY m.CustomerId ORDER BY m.Month) AS PreviousMonth,
       SUM(m.Amount) OVER (PARTITION BY m.CustomerId ORDER BY m.Month
                           ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS RunningTotal
FROM monthly AS m
ORDER BY m.CustomerId, m.Month
OPTION (MAXDOP 1);
