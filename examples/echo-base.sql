use EchoBase;
go
create table dbo.TransportStatus (
    transport_id int not null primary key
);
go
create table dbo.FuelChecks (
    transport_id int not null primary key,
    fueled bit not null
);
go
create view dbo.DepartureChecks as
    select
        t.transport_id,
        f.fueled,
        b.boarding_confirmed
    from dbo.TransportStatus as t
    left join dbo.FuelChecks as f on f.transport_id = t.transport_id
    left join dbo.BoardingLog as b on b.transport_id = t.transport_id;
