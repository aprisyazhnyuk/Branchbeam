use EchoBase;
go
create table dbo.BoardingLog (
    transport_id int not null primary key,
    boarding_confirmed bit not null
);
