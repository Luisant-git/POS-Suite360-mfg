import { Injectable, BadRequestException } from '@nestjs/common';
import { CreateCustomerDto } from './dto/create-customer.dto';
import { UpdateCustomerDto } from './dto/update-customer.dto';
import { PrismaService } from '../prisma/prisma.service';

const GST_STATE_MAP: Record<string, string> = {
  '01': '01 - Jammu & Kashmir', '02': '02 - Himachal Pradesh', '03': '03 - Punjab',
  '04': '04 - Chandigarh', '05': '05 - Uttarakhand', '06': '06 - Haryana',
  '07': '07 - Delhi', '08': '08 - Rajasthan', '09': '09 - Uttar Pradesh',
  '10': '10 - Bihar', '11': '11 - Sikkim', '12': '12 - Arunachal Pradesh',
  '13': '13 - Nagaland', '14': '14 - Manipur', '15': '15 - Mizoram',
  '16': '16 - Tripura', '17': '17 - Meghalaya', '18': '18 - Assam',
  '19': '19 - West Bengal', '20': '20 - Jharkhand', '21': '21 - Odisha',
  '22': '22 - Chhattisgarh', '23': '23 - Madhya Pradesh', '24': '24 - Gujarat',
  '25': '25 - Daman & Diu', '26': '26 - Dadra & Nagar Haveli', '27': '27 - Maharashtra',
  '29': '29 - Karnataka', '30': '30 - Goa', '31': '31 - Lakshadweep',
  '32': '32 - Kerala', '33': '33 - Tamil Nadu', '34': '34 - Puducherry',
  '35': '35 - Andaman & Nicobar Islands', '36': '36 - Telangana',
  '37': '37 - Andhra Pradesh', '38': '38 - Ladakh',
};

function normalizeState(rawState: string, gstNumber: string | null): string | null {
  const s = (rawState || '').trim();
  if (s) {
    const codeMatch = s.match(/^(\d{2})\b/);
    if (codeMatch && GST_STATE_MAP[codeMatch[1]]) {
      return GST_STATE_MAP[codeMatch[1]];
    }
    const lower = s.toLowerCase();
    const byName = Object.values(GST_STATE_MAP).find(v => v.toLowerCase().includes(lower));
    if (byName) return byName;
    return s;
  }
  if (gstNumber && gstNumber.length >= 2) {
    return GST_STATE_MAP[gstNumber.slice(0, 2)] || null;
  }
  return null;
}

@Injectable()
export class CustomersService {
  constructor(private prisma: PrismaService) {}

  create(createCustomerDto: CreateCustomerDto) {
    const { productRates, ...data } = createCustomerDto;
    return this.prisma.customer.create({
      data: {
        ...data,
        productRates: productRates?.length ? {
          create: productRates
        } : undefined
      },
      include: {
        productRates: {
          include: {
            product: true
          }
        }
      }
    });
  }

  findAll() {
    return this.prisma.customer.findMany({
      orderBy: { id: 'desc' },
      include: {
        productRates: {
          include: {
            product: true
          }
        }
      }
    });
  }

  findOne(id: number) {
    return this.prisma.customer.findUnique({
      where: { id },
      include: {
        productRates: {
          include: {
            product: true
          }
        }
      }
    });
  }

  async update(id: number, updateCustomerDto: UpdateCustomerDto) {
    const { productRates, ...data } = updateCustomerDto;
    
    if (productRates) {
      await this.prisma.customerProductRate.deleteMany({ where: { customerId: id } });
    }

    return this.prisma.customer.update({
      where: { id },
      data: {
        ...data,
        productRates: productRates?.length ? {
          create: productRates
        } : undefined
      },
      include: {
        productRates: {
          include: {
            product: true
          }
        }
      }
    });
  }

  remove(id: number) {
    return this.prisma.customer.delete({
      where: { id },
    });
  }

  async getCustomerRates(customerId: number) {
    return this.prisma.customerProductRate.findMany({
      where: { customerId },
      include: { product: true },
      orderBy: { productId: 'asc' },
    });
  }

  async upsertCustomerRate(customerId: number, productId: number, rate: number) {
    return this.prisma.customerProductRate.upsert({
      where: {
        customerId_productId: { customerId, productId },
      },
      update: { rate },
      create: { customerId, productId, rate },
    });
  }

  async setCustomerRates(customerId: number, rates: { productId: number; rate: number }[], replaceAll = true) {
    if (replaceAll) {
      await this.prisma.customerProductRate.deleteMany({ where: { customerId } });
      const validRates = rates.filter(item => item.productId > 0 && item.rate > 0);
      if (validRates.length > 0) {
        await this.prisma.customerProductRate.createMany({
          data: validRates.map(item => ({
            customerId,
            productId: Number(item.productId),
            rate: Number(item.rate)
          }))
        });
      }
      return this.getCustomerRates(customerId);
    }
    const results = [];
    for (const item of rates) {
      if (item.productId > 0) {
        const res = await this.upsertCustomerRate(customerId, Number(item.productId), Number(item.rate));
        results.push(res);
      }
    }
    return results;
  }

  async importCustomers(rows: any[]) {
    if (!Array.isArray(rows)) {
      throw new BadRequestException('customers array is required');
    }

    const existingAll = await this.prisma.customer.findMany();
    const byGst = new Map<string, any>();
    const byName = new Map<string, any>();

    for (const c of existingAll) {
      if (c.gstNumber) {
        byGst.set(c.gstNumber.trim().toUpperCase(), c);
      }
      if (c.name) {
        byName.set(c.name.trim().toLowerCase(), c);
      }
    }

    let created = 0;
    let updated = 0;
    let skipped = 0;
    const errors: { row: number; name: string; error: string }[] = [];

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i] || {};
      const name = (row['Customer Name'] ?? row['name'] ?? '').toString().trim();
      if (!name) {
        skipped++;
        errors.push({ row: i + 2, name: '', error: 'Customer Name is required' });
        continue;
      }

      const rawGst = (row['GST Number'] ?? row['GSTIN'] ?? row['gstNumber'] ?? '').toString().trim().toUpperCase();
      const gstNumber = rawGst || null;
      const rawPhone = (row['Mobile Number'] ?? row['Phone'] ?? row['phone'] ?? '').toString().trim();
      const rawEmail = (row['Email'] ?? row['email'] ?? '').toString().trim();
      const rawContact = (row['Contact Person'] ?? row['contactPerson'] ?? '').toString().trim();
      const rawAddress = (row['Billing Address'] ?? row['Address'] ?? row['address'] ?? '').toString().trim();
      const rawShipping = (row['Shipping Address'] ?? row['shippingAddress'] ?? '').toString().trim();
      const rawState = (row['State'] ?? row['state'] ?? '').toString().trim();
      const rawBalType = (row['Balance Type'] ?? row['openingBalanceType'] ?? 'Dr').toString().trim();

      const openingBalance = Number(row['Opening Balance'] ?? row['openingBalance'] ?? 0) || 0;
      const creditLimit = Number(row['Credit Limit'] ?? row['creditLimit'] ?? 0) || 0;
      const parsedCreditDays = parseInt((row['Credit Days'] ?? row['creditDays'] ?? 30).toString(), 10);
      const creditDays = Number.isFinite(parsedCreditDays) ? parsedCreditDays : 30;

      const data = {
        name,
        contactPerson: rawContact || null,
        phone: rawPhone,
        email: rawEmail || null,
        address: rawAddress || null,
        state: normalizeState(rawState, gstNumber),
        gstNumber,
        shippingAddress: rawShipping || null,
        openingBalance,
        openingBalanceType: /^cr/i.test(rawBalType) ? 'Cr' : 'Dr',
        creditLimit,
        creditDays,
      };

      try {
        let existing = gstNumber ? byGst.get(gstNumber) : undefined;
        if (!existing) {
          const nameMatch = byName.get(name.toLowerCase());
          if (nameMatch && (!gstNumber || !nameMatch.gstNumber || nameMatch.gstNumber.trim().toUpperCase() === gstNumber)) {
            existing = nameMatch;
          }
        }

        if (existing) {
          const saved = await this.prisma.customer.update({
            where: { id: existing.id },
            data,
          });
          if (saved.gstNumber) byGst.set(saved.gstNumber.trim().toUpperCase(), saved);
          byName.set(saved.name.trim().toLowerCase(), saved);
          updated++;
        } else {
          const saved = await this.prisma.customer.create({ data });
          if (saved.gstNumber) byGst.set(saved.gstNumber.trim().toUpperCase(), saved);
          byName.set(saved.name.trim().toLowerCase(), saved);
          created++;
        }
      } catch (err: any) {
        skipped++;
        errors.push({ row: i + 2, name, error: err?.message || 'Database error' });
      }
    }

    return { created, updated, skipped, total: rows.length, errors };
  }
}
